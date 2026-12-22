import { EventEmitter } from 'node:events';
import * as os from 'node:os';
import { fetch as undiciFetch, type Dispatcher } from 'undici';
import { load as cheerioLoad } from 'cheerio';
import PQueue from 'p-queue';
import type {
  ContentKind,
  CrawlConfig,
  CrawlProgress,
  CrawlSummary,
  DiscoveredLink,
  Indexability,
} from '@freecrawl/shared-types';
import {
  createCredentialGate,
  credentialSeeds,
  isSameSite as isSameCredentialSite,
  type CredentialGate,
} from '@freecrawl/shared-types';
import {
  type ProjectDb,
  type ProbeWrite,
  EXPENSIVE_ISSUE_DEFINITIONS,
  SOFT404_PROBE_META_KEY,
} from '@freecrawl/db';
import {
  normalizeUrl,
  isSameHost,
  extractExtension,
  isInScope,
  isPrivateHost,
  isUrlMalformed,
  detectUrlTrap,
  calendarPatternKey,
  resolveStartUrl,
  compileUrlRegexRewrites,
  toEscapedFragmentUrl,
  type UrlRewriteOptions,
} from './url-utils.js';
import { hammingDistance } from './simhash.js';
import {
  parseHtml,
  estimatePixelWidth,
  canonicalCharset,
  readServedHeadSignals,
  META_DESCRIPTION_FONT_PX,
  type ParsedPage,
} from './html-parser.js';
import { analyseCookies, extractSetCookies } from './cookies.js';
import { loadRobots, robotsUserAgentToken, type RobotsChecker } from './robots.js';
import {
  BROWSER_FALLBACK_UA,
  buildDigestAuthHeader,
  buildLenientDispatcher,
  collectNetworkDiagnostics,
  defaultRequestHeaders,
  detectHttpProtocol,
  type DigestChallenge,
  formatFetchError,
  initHttpClient,
  isServerAnswerError,
  configuredProxyUrl,
  effectiveProxyUrl,
  directModeLookup,
  MOBILE_USER_AGENT,
  parseDigestChallenge,
  redactUrlSecrets,
  type ScopedCredentials,
} from './http-client.js';
import { setActiveDnsHook } from './dns-resolver.js';
import { probeAlpn } from './alpn-probe.js';
import { discoverSitemapUrls, fetchSitemaps, resolveSitemapUrls, type SitemapEntry } from './sitemap.js';
import { runJsonExtractionRules } from './extraction.js';
import { SessionCookieJar } from './cookie-jar.js';
import { runBrowserLogin } from './browser-login.js';
import type { WebhookCounts, WebhookPayload } from './webhook.js';
import {
  BLOCK_PAGE_SCAN_BYTES,
  detectBlockPage,
  detectBotProtection,
  detectBotProtectionVerdict,
  detectChallengePage,
  wantsBlockPageBody,
  type BlockVerdict,
} from './bot-protection.js';

export { detectBlockPage, detectBotProtection, detectChallengePage } from './bot-protection.js';

export interface CrawlerEvents {
  progress: (p: CrawlProgress) => void;
  done: (summary: CrawlSummary) => void;
  /**
   * Fired exactly once when `stop()` transitions the crawler into the
   * stopped state. `done` is deliberately suppressed after a stop (a
   * zombie crawler's done-event would clobber the next crawl's UI
   * state), so hosts that need a "this crawl is over, whatever the
   * reason" signal must listen to BOTH `done` and `stopped` — e.g. the
   * desktop app's power-save blocker release.
   */
  stopped: () => void;
  error: (message: string) => void;
  warn: (message: string) => void;
  info: (message: string) => void;
  debug: (message: string) => void;
  /**
   * Outcome of the crawl-finished webhook. It usually arrives after `done`,
   * when hosts have already let go of the crawler, so it is not an `info`
   * line: the desktop drops those from a crawl that is no longer active, and
   * a webhook that failed did so without a trace.
   */
  webhook: (result: { ok: boolean; message: string }) => void;
}

interface QueueItem {
  url: string;
  depth: number;
  /** How many redirect hops led here (0 for items from link extraction). */
  redirectHopCount?: number;
  /**
   * Set only by `enqueueResources`, naming the Spider → Crawl row whose
   * "Crawl" box put this URL in the queue. The matching "Store" box then
   * decides whether the fetched resource keeps its URL row.
   *
   * Carried on the queue item rather than re-derived from the response's
   * content type at write time, because the two disagree exactly where it
   * matters: a `.zip` reached through an ordinary hyperlink and a `.mp4`
   * reached through `<video src>` both detect as `'other'`, and only the
   * second one is governed by "Store Media".
   *
   * Absent for links, sitemap entries, redirect hops, and the resources
   * mined out of stylesheets — none of those are gated on storage.
   */
  resourceRow?: 'image' | 'css' | 'js' | 'media';
  /**
   * Fetch this URL and record it, but do not follow anything it links to.
   * Set by "Check Links Outside of Start Folder": the point of that
   * option is to learn a status code, not to leave the start folder.
   *
   * A leaf flag rather than an inflated depth, so the URL's reported
   * crawl depth stays the number of hops it actually took to reach.
   */
  checkOnly?: boolean;
}

const EXT_TO_KIND: Record<string, ContentKind> = {
  // HTML-ish page extensions. Reached only when the response carried no
  // usable Content-Type (WAF/CDN block pages, some misconfigured origins);
  // without these entries a `/urun.php` or `/page.html` with a missing
  // Content-Type fell to `'other'` and vanished from every
  // content_kind='html' issue filter — the page silently disappeared from
  // the audit.
  html: 'html',
  htm: 'html',
  xhtml: 'html',
  php: 'html',
  asp: 'html',
  aspx: 'html',
  jsp: 'html',
  css: 'css',
  js: 'js',
  mjs: 'js',
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  gif: 'image',
  webp: 'image',
  svg: 'image',
  ico: 'image',
  pdf: 'pdf',
  woff: 'font',
  woff2: 'font',
  ttf: 'font',
  otf: 'font',
  eot: 'font',
};

// Statuses a HEAD request often reports that differ from a real GET: many
// CDNs/WAFs answer a HEAD with 403/405 but a GET with 200 (e.g. Netflix
// HEAD 403 / GET 200). Retry these — plus any 5xx or transport failure —
// with GET before recording, so the status matches what a visitor sees.
// Module-scope so the external-probe hot path doesn't rebuild it per URL.
/** Memory-watchdog samples (2 s apart) to wait for RSS to fall back below
 *  the resume threshold before concluding it never will — 5 minutes. */
const MEMORY_STUCK_SAMPLES = 150;

const HEAD_UNRELIABLE_STATUSES = new Set([
  400, 401, 403, 405, 406, 409, 429, 501,
]);

/** What the post-crawl image probe stores for one image. */
interface ImageProbeResult {
  status: number;
  /** Content-Length, when the server sent a usable one. */
  length: number | null;
}

/** Recorded for an image behind more than 20 redirects: no image is
 *  reachable, and 508 (Loop Detected) keeps it in Broken Image Src. */
const IMAGE_REDIRECT_LIMIT_STATUS = 508;

// Known X-Robots-Tag directive keywords. Anything else appearing before a
// colon is a bot name (`googlebot: noindex`), not a directive — but a real
// directive can ALSO carry a colon (`unavailable_after: <date>`,
// `max-snippet: -1`), so "has a colon → bot-scoped" is wrong. Membership
// here is how we tell the two apart.
const X_ROBOTS_DIRECTIVES = new Set([
  'all',
  'noindex',
  'index',
  'nofollow',
  'follow',
  'none',
  'noarchive',
  'nosnippet',
  'noimageindex',
  'notranslate',
  'unavailable_after',
  'max-snippet',
  'max-image-preview',
  'max-video-preview',
  'indexifembedded',
]);

/**
 * Which of `noindex` / `nofollow` an `X-Robots-Tag` header applies to US.
 *
 * The header may scope directives to a specific bot
 * (`X-Robots-Tag: bingbot: noindex`), which only that bot honours. The old
 * check was `header.includes('noindex')`, so a `bingbot: noindex` marked a
 * page non-indexable that Google indexes fine. Honour a directive only when
 * it is un-scoped (applies to every bot) or scoped to a bot we model: the
 * crawl's own UA token, or Googlebot (the indexer the Indexability column
 * fundamentally represents — consistent with the meta-robots handling).
 *
 * `none` is the shorthand for `noindex, nofollow`.
 */
export function xRobotsTagDirectives(
  header: string,
  uaToken: string,
): { noindex: boolean; nofollow: boolean } {
  const ua = uaToken.toLowerCase();
  let noindex = false;
  let nofollow = false;
  const apply = (directives: string): void => {
    if (/\bnone\b/.test(directives)) {
      noindex = true;
      nofollow = true;
      return;
    }
    if (/\bnoindex\b/.test(directives)) noindex = true;
    if (/\bnofollow\b/.test(directives)) nofollow = true;
  };
  // A bot name scopes every directive that FOLLOWS it in the header, not
  // just the one it is glued to: `X-Robots-Tag: bingbot: noindex, nofollow`
  // is Bing's whole instruction list, so a Googlebot-shaped crawl must
  // ignore the `nofollow` too. Splitting on `,` and judging each segment
  // in isolation leaked that second directive onto every bot — a page
  // another engine was told not to follow silently lost its outlinks here.
  // The scope therefore persists until a different bot name appears; a
  // directive before any bot name is un-scoped and applies to everyone.
  let scope: string | null = null;
  for (const rawSegment of header.split(',')) {
    const segment = rawSegment.trim().toLowerCase();
    if (!segment) continue;
    const colon = segment.indexOf(':');
    if (colon > 0) {
      const head = segment.slice(0, colon).trim();
      // `head` is a bot name only if it isn't itself a directive keyword
      // (which would mean this is a valued directive like `max-snippet: 5`).
      if (!X_ROBOTS_DIRECTIVES.has(head)) {
        scope = head;
        if (head !== 'googlebot' && head !== ua) continue; // other bot
        apply(segment.slice(colon + 1));
        continue;
      }
    }
    // Inside another bot's group — not ours to honour.
    if (scope !== null && scope !== 'googlebot' && scope !== ua) continue;
    apply(segment);
  }
  return { noindex, nofollow };
}

/**
 * Bot protection, WAF or rate limit answering instead of the site — see
 * `bot-protection.ts`. Judged on the headers first; an error response the
 * headers don't settle has the head of its body read (and so consumed) for
 * the vendor's block page. Nothing downstream reads a 4xx/5xx body, so the
 * read costs only the bytes; 2xx/3xx bodies are never touched here.
 */
async function detectBlockedResponse(res: Response): Promise<BlockVerdict | null> {
  const byHeader = detectBotProtectionVerdict(res.status, res.headers);
  // A 429 is a limit whatever the body says; the body only names who set it
  // ("Cloudflare rate limit (error 1015…)" over a bare "Rate limited").
  if ((byHeader && res.status !== 429) || !wantsBlockPageBody(res.status, res.headers)) return byHeader;
  const byPage = detectBlockPage(res.status, res.headers, await readBodyPrefix(res, BLOCK_PAGE_SCAN_BYTES));
  return byPage ?? byHeader;
}

/** Back-compat convenience wrapper. */
export function xRobotsTagNoindex(header: string, uaToken: string): boolean {
  return xRobotsTagDirectives(header, uaToken).noindex;
}

const CERT_VERIFY_ERROR_RE =
  /UNABLE_TO_VERIFY_LEAF_SIGNATURE|UNABLE_TO_GET_ISSUER_CERT_LOCALLY|SELF_SIGNED_CERT_IN_CHAIN|DEPTH_ZERO_SELF_SIGNED_CERT|CERT_UNTRUSTED/;
function isCertVerifyError(err: unknown): boolean {
  return CERT_VERIFY_ERROR_RE.test(formatFetchError(err));
}

// DNS / TCP-connect failures are method- and UA-independent — a browser-UA
// GET can't recover them, so retrying only doubles the wait on a dead host.
// (HTTP/2 resets, headers-timeouts and 4xx/5xx statuses CAN differ on GET,
// so those still get the retry.)
const HARD_TRANSPORT_ERROR_RE =
  /ENOTFOUND|EAI_AGAIN|ENODATA|ESERVFAIL|ECONNREFUSED|UND_ERR_CONNECT_TIMEOUT/;
function isHardTransportError(err: unknown): boolean {
  return HARD_TRANSPORT_ERROR_RE.test(formatFetchError(err));
}

/**
 * Collects post-crawl probe results and hands them to the writer in
 * batches — see `ProjectDb.applyProbeWrites` for why they are not
 * written one row at a time on the crawler's own connection.
 *
 * Flushes are chained so batches reach the writer in order and never
 * overlap; the final `flush()` awaits everything still in flight, which
 * is what lets a probe phase report "complete" only once its rows are on
 * disk. A rejected batch is reported through `onError` and dropped
 * rather than left to poison the chain for every batch after it.
 */
export class ProbeWriteBuffer {
  private pending: ProbeWrite[] = [];
  private chain: Promise<void> = Promise.resolve();

  constructor(
    private readonly write: (writes: ProbeWrite[]) => Promise<void>,
    private readonly onError: (err: unknown) => void,
    private readonly batchSize = 200,
  ) {}

  push(write: ProbeWrite): void {
    this.pending.push(write);
    if (this.pending.length >= this.batchSize) void this.flush();
  }

  flush(): Promise<void> {
    if (this.pending.length > 0) {
      const batch = this.pending;
      this.pending = [];
      this.chain = this.chain.then(() => this.write(batch)).catch(this.onError);
    }
    return this.chain;
  }
}

/** Pacing + progress bookkeeping for one post-crawl probe phase. */
interface ProbeProgress {
  /** Human-readable phase name, used verbatim in the progress line. */
  label: string;
  total: number;
  /** Items dispatched so far — slightly ahead of items finished, by at
   *  most the worker count, which is what a progress line wants. */
  started: number;
  lastEmitAt: number;
}

export class Crawler extends EventEmitter {
  private config: CrawlConfig;
  private readonly db: ProjectDb;
  private queue: PQueue;
  private externalQueue: PQueue;
  private seen = new Set<string>();
  /** `seen.size` when the set was released at the end of a crawl, so the
   *  final progress frames still report how many URLs were discovered. */
  private discoveredAtEnd = 0;
  private externalSeen = new Set<string>();
  private pending = 0;
  private crawled = 0;
  private failed = 0;
  private totalResponseTimeMs = 0;
  private responseSamples = 0;
  private startedAt = 0;
  /** The crawl-finished webhook POST in flight, if any (see `webhookSettled`). */
  private webhookDelivery: Promise<void> | null = null;
  private stopped = false;
  private running = false;
  private paused = false;
  /**
   * Tracks "the queue is paused because the memory soft cap was hit, not
   * because the user clicked Pause." Lets the memory monitor resume only
   * the auto-pauses it caused, never overriding a user pause.
   */
  private memoryAutoPaused = false;
  private memoryMonitorTimer: NodeJS.Timeout | null = null;
  /**
   * Live AbortControllers for in-flight HTTP fetches in the main URL
   * pipeline. Pause / Stop abort every member so the crawl actually
   * stops instead of letting `concurrency` (often 20) more URLs land
   * in the table after the user clicked the button. Each call site
   * adds itself in `try` and removes itself in `finally`.
   */
  private inFlightFetchControllers = new Set<AbortController>();
  /** Authenticated session cookies established by the pre-crawl form-login
   *  sequence, replayed on every request. Null when form login is off. */
  private sessionJar: SessionCookieJar | null = null;
  private robots: RobotsChecker | null = null;
  /**
   * robots.txt checker per ORIGIN. A single start-origin checker was wrong
   * for cross-protocol (http vs https of the same host) and subdomain /
   * all-subdomains crawls: robots-parser returns `undefined` for a URL whose
   * origin doesn't match the file it parsed, which `?? true` turned into
   * "allowed", so those URLs bypassed robots entirely. Each origin now gets
   * its own checker, loaded lazily and cached.
   */
  private robotsByOrigin = new Map<string, RobotsChecker>();
  /** robots.txt fetches in flight, by origin (load-once guard). */
  private robotsLoads = new Map<string, Promise<RobotsChecker>>();
  /** Aborts every robots.txt fetch on Stop, so a slow or retrying one
   *  never holds the crawl's wind-down hostage. */
  private readonly robotsAbort = new AbortController();
  /**
   * URLs that reached `enqueue` while their origin's robots.txt was still
   * loading, keyed by origin then URL. They wait here and go back through
   * `enqueue` once the file lands. Letting them through optimistically
   * meant a refresh crawl — which queues every known URL at once — fetched
   * every disallowed page before the checker existed.
   */
  private robotsDeferred = new Map<string, Map<string, QueueItem>>();
  /** robots.txt `Crawl-delay` for the start origin, in ms (0 = none). */
  private robotsCrawlDelayMs = 0;
  /** Monotonic dispatch clock for the maxRps gate (see acquireRateSlot). */
  private nextDispatchAt = 0;
  private progressTimer: NodeJS.Timeout | null = null;
  private memoryWatchdogTimer: NodeJS.Timeout | null = null;
  /** Periodic post-crawl-style recompute of expensive issue counters
   * while the crawl is still running, so the sidebar number is < 30 s
   * stale instead of "0 until crawl ends". The desktop host routes the
   * pass to the writer worker through the injected `recomputeIssues`
   * hook; in RAM-only storage mode there is no worker and it runs on
   * this thread. Either way a slow pass must not be re-issued every
   * 30 s regardless: the next tick waits at least
   * `ISSUE_RECOMPUTE_DUTY_DIVISOR` × the previous pass's duration, so
   * the recompute can never occupy more than a fixed share of wall
   * time — on the main thread that share is the freeze budget. */
  private issueRecomputeTimer: NodeJS.Timeout | null = null;
  private static readonly ISSUE_RECOMPUTE_INTERVAL_MS = 30_000;
  // Upper bound on the adaptive interval. The pass no longer holds the
  // writer (it runs on the maintenance worker and writes in short
  // batches), so the bound only limits how much CPU / disk the crawl
  // shares with it: 5 min made a slow pass run back-to-back — a 62k-page
  // project spent 8 min per pass and re-armed after 5.
  private static readonly ISSUE_RECOMPUTE_MAX_INTERVAL_MS = 30 * 60_000;
  private static readonly ISSUE_RECOMPUTE_DUTY_DIVISOR = 4;
  private issueRecomputeInFlight = false;
  private startIssueRecomputeTimer(): void {
    this.scheduleIssueRecompute(Crawler.ISSUE_RECOMPUTE_INTERVAL_MS);
  }
  private scheduleIssueRecompute(delayMs: number): void {
    if (this.issueRecomputeTimer) return;
    this.issueRecomputeTimer = setTimeout(() => {
      this.issueRecomputeTimer = null;
      if (this.stopped || !this.running) return;
      // Skip while paused or while a previous pass is still running —
      // on a 1M-URL DB the recompute can outlive its own interval, and
      // piling RPCs on the writer worker would starve per-URL writes
      // behind a queue of issue passes.
      if (this.paused || this.issueRecomputeInFlight) {
        this.scheduleIssueRecompute(Crawler.ISSUE_RECOMPUTE_INTERVAL_MS);
        return;
      }
      this.issueRecomputeInFlight = true;
      const startedAt = Date.now();
      void this.recomputeIssues(EXPENSIVE_ISSUE_DEFINITIONS)
        .catch((err) => {
          this.emit(
            'debug',
            `issue counter recompute failed: ${err instanceof Error ? err.message : String(err)}`,
          );
        })
        .finally(() => {
          this.issueRecomputeInFlight = false;
          const tookMs = Date.now() - startedAt;
          const nextMs = Math.min(
            Crawler.ISSUE_RECOMPUTE_MAX_INTERVAL_MS,
            Math.max(
              Crawler.ISSUE_RECOMPUTE_INTERVAL_MS,
              tookMs * Crawler.ISSUE_RECOMPUTE_DUTY_DIVISOR,
            ),
          );
          if (nextMs > Crawler.ISSUE_RECOMPUTE_INTERVAL_MS) {
            this.emit(
              'debug',
              `issue counter recompute took ${Math.round(tookMs / 1000)} s — next pass in ${Math.round(nextMs / 1000)} s`,
            );
          }
          if (!this.stopped && this.running) this.scheduleIssueRecompute(nextMs);
        });
    }, delayMs);
  }
  private stopIssueRecomputeTimer(): void {
    if (this.issueRecomputeTimer) {
      clearTimeout(this.issueRecomputeTimer);
      this.issueRecomputeTimer = null;
    }
  }

  /** Wave 6 — Periodic checkpoint of the in-memory pending queue
   * (URLs already enqueued but not yet fetched). Survives process
   * crashes / OS reboots / OOM so the next launch can offer to
   * resume. We snapshot from `seen + pending`-tracked items rather
   * than poking p-queue's internals; the pending closure is captured
   * as a `Map<url, depth>` updated alongside `enqueue` / completion.
   * 30 s cadence balances recovery-loss window vs DB write pressure
   * — at 100 URL/s a 30 s window is at most 3000 dropped URLs that
   * the user has to re-fetch (cheap; their DB rows already exist as
   * link stubs so dedup catches duplicates). */
  private queueCheckpointTimer: NodeJS.Timeout | null = null;
  private static readonly QUEUE_CHECKPOINT_INTERVAL_MS = 30_000;
  /** Pending queue snapshot used by the checkpoint timer. Mirrors
   * what's in `this.queue` minus already-completed items. */
  private pendingItems = new Map<string, number>();
  /**
   * Enqueues and completions accumulated since the last checkpoint.
   * Shipping this delta instead of the whole of `pendingItems` is what
   * keeps the checkpoint proportional to crawl throughput: on a crawl
   * with a 200k-URL frontier the old full snapshot rebuilt a 200k-entry
   * array on the main thread, structured-cloned it to the writer worker
   * and re-inserted every row twice a minute, which blocked the writer
   * FIFO the per-URL page writes share and stalled the crawl loop for
   * tens of seconds each pass. The delta is a few hundred rows.
   */
  private queueAdded = new Map<string, number>();
  private queueRemoved = new Set<string>();
  /** First tick of a run does a full replace so the table starts in a
   *  known state; set again after a failed write to resynchronise. */
  private queueCheckpointNeedsFull = true;
  private startQueueCheckpointTimer(): void {
    if (this.queueCheckpointTimer) return;
    // A resumed run inherits rows written by the previous process, and
    // a fresh run may inherit a discarded checkpoint, so the first tick
    // always rebuilds from `pendingItems` rather than trusting the
    // table to match.
    this.queueCheckpointNeedsFull = true;
    this.queueAdded.clear();
    this.queueRemoved.clear();
    this.queueCheckpointTimer = setInterval(() => {
      if (this.stopped || !this.running) return;
      void this.flushQueueCheckpoint();
      // Piggyback the planner-statistics refresh on the same tick. A
      // crawl starts with empty tables, so any plan chosen at row zero
      // assumes tables that never grow; `optimize` re-analyses only when
      // a main table has doubled, so most ticks just compare row counts.
      void this.dbCall<void>('optimize', []).catch(() => {
        /* statistics are an optimisation, never a correctness input */
      });
    }, Crawler.QUEUE_CHECKPOINT_INTERVAL_MS);
  }
  private async flushQueueCheckpoint(): Promise<void> {
    const full = this.queueCheckpointNeedsFull;
    if (!full && this.queueAdded.size === 0 && this.queueRemoved.size === 0) return;
    const patch = full
      ? {
          replaceAll: true,
          added: Array.from(this.pendingItems, ([url, depth]) => ({ url, depth })),
          removed: [],
        }
      : {
          replaceAll: false,
          added: Array.from(this.queueAdded, ([url, depth]) => ({ url, depth })),
          removed: Array.from(this.queueRemoved),
        };
    // Clear before awaiting so events arriving during the write land in
    // the next delta instead of being written twice.
    this.queueAdded.clear();
    this.queueRemoved.clear();
    this.queueCheckpointNeedsFull = false;
    try {
      await this.dbCall<void>('checkpointQueue', [patch, this.config.startUrl]);
    } catch (err) {
      // The delta is already gone, so fall back to a full rebuild next
      // tick — otherwise the checkpoint would silently drift from the
      // live queue and a resume would replay the wrong set.
      this.queueCheckpointNeedsFull = true;
      this.emit(
        'debug',
        `queue checkpoint failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  private stopQueueCheckpointTimer(): void {
    if (this.queueCheckpointTimer) {
      clearInterval(this.queueCheckpointTimer);
      this.queueCheckpointTimer = null;
    }
  }
  /**
   * Aborts any in-flight sitemap discovery on stop(). Without this, a
   * 21k-URL sitemap continues parsing in the background after Stop and
   * the resulting 'info' / 'done' events leak into the next crawl.
   */
  private sitemapAbort: AbortController | null = null;
  private readonly includeRegexes: RegExp[];
  private readonly excludeRegexes: RegExp[];
  /** Parameter names exempt from the query-string filter, folded once
   *  because the filter runs on every discovered URL. */
  private readonly queryStringExceptions: Set<string>;
  /**
   * Snapshotted once in the constructor so the URL-rewrite pass costs
   * nothing per call (no `?:` chains, no per-link `if`s) and so changing
   * config mid-crawl can't desync the seen-set's keying.
   */
  private readonly urlRewrites: UrlRewriteOptions;
  /** Effective proxy resolved in the constructor, reused by the start-URL
   *  probe so it doesn't reset the global dispatcher back to direct. */
  private readonly resolvedProxy: string;
  /** Negotiated ALPN protocol per `host:port`, probed once per host. */
  private readonly alpnByHost = new Map<string, Promise<string | null>>();

  /**
   * Optional freeze-watchdog hook. The desktop main process injects a
   * callback that publishes the current "what is the crawler doing
   * right now" string into a SharedArrayBuffer the watchdog reads. We
   * deliberately keep this opt-in (default no-op) so the headless CLI
   * doesn't need to know about the watchdog at all.
   */
  private readonly setOp: (op: string) => void;

  /**
   * Optional async HTML parser. Defaults to the synchronous in-process
   * `parseHtml` from `./html-parser.js` (used by the headless CLI
   * which has no worker pool). The desktop main process injects an
   * implementation that dispatches into a `worker_threads` pool so
   * cheerio's CPU work runs off the main thread — that single change
   * eliminates the 12-25 s "fetch" stalls observed on large mağaza /
   * blog HTML pages.
   */
  private readonly parsePage: (
    html: string,
    pageUrl: string,
    opts: Parameters<typeof parseHtml>[2],
  ) => Promise<ReturnType<typeof parseHtml>>;

  /**
   * Optional async writer for the per-URL hot path. When present, the
   * crawler ships the upsert + headers + body snapshot + links +
   * images batch to a writer worker thread instead of running the
   * SQLite transaction on its own thread. Defaults to a synchronous
   * inline implementation that mirrors the legacy code path so the
   * CLI keeps working without any worker plumbing.
   */
  private readonly writeFetchedUrl: (
    payload: Parameters<ProjectDb['writeFetchedUrl']>[0],
  ) => Promise<{ urlId: number }>;

  /**
   * Optional async hook for the post-crawl issue recompute. When the
   * desktop main process injects a writer-worker bridge here, the
   * 70+ correlated subqueries run off the main thread — without it,
   * a 5K-URL crawl freezes the renderer for ~45 s in the post-crawl
   * phase ("materialise-issues"). Defaults to running the recompute
   * inline (CLI / test contexts).
   */
  private readonly recomputeIssues: (
    definitions: ReadonlyArray<readonly [string, string]>,
  ) => Promise<void>;

  /**
   * Generic post-crawl SQL-pass dispatch. Methods like
   * `recomputeInlinks`, `recomputeRedirectChains`,
   * `recomputeHreflangAnalysis`, `recomputeHreflangInconsistent`,
   * `recomputePaginationSequence` are sync void calls on `ProjectDb`
   * — running them inline on the main thread blocks the renderer for
   * ~5-15 s combined on a 5K+ URL crawl. The desktop host injects a
   * writer-worker dispatcher here so each pass runs off-thread; CLI /
   * tests fall back to calling the method directly on `this.db`.
   */
  private readonly runDbPass: (methodName: string) => Promise<void>;

  /**
   * Generic single-method writer dispatcher with a typed return value.
   * The desktop host routes this through the writer-worker pool so the
   * crawler's per-URL hot-path writes (`upsertUrl` for redirects/non-
   * HTML, `updateExternalProbe`, `setUrlHeaders`, `setSitemapUrls`,
   * `checkpointQueue`) all share the SAME SQLite writer connection as
   * `writeFetchedUrl`. Without this, the main-thread `ProjectDb` and
   * the worker's `ProjectDb` are TWO writer connections fighting for
   * the SQLite writer lock — even with a 10 s `busy_timeout` PRAGMA,
   * a long-running pass on the worker (`recomputeUrlsIssuesYielding`)
   * can starve the main thread out of the lock window and surface as
   * `Queue error: database is locked` / `External probe error:
   * database is locked`. Routing these high-frequency writes through
   * the same worker eliminates the contention by serialising them
   * through the worker's JS-level FIFO instead of SQLite's lock.
   * Defaults to a sync wrapper around `this.db[method](...args)` so
   * the CLI keeps working unchanged.
   */
  private readonly dbCall: <T>(method: string, args: unknown[]) => Promise<T>;

  /**
   * Reads what the crawl-finished webhook reports. The issue counters take
   * about two seconds on a 100k-URL project, so the desktop reads them on
   * its reader worker; the default reads inline, for the CLI and tests.
   */
  private readonly readWebhookCounts: () => Promise<WebhookCounts>;

  /**
   * Explicit re-fetch list for a targeted Re-Spider run, or null for a
   * normal crawl. Non-null also implies "never wipe the project" — a
   * re-spider updates rows in place, it does not start a new data set.
   */
  private readonly respiderSeeds: string[] | null;
  private readonly respiderSeedSet: ReadonlySet<string>;
  /** Host callback after a new-site project wipe — see the constructor. */
  private readonly onProjectReset: (() => void) | null;

  /** True when this run resumes an interrupted crawl from a checkpoint. */
  private readonly resumeOnly: boolean;

  /**
   * V2 — Optional Playwright renderer. Returns the post-JS DOM dump for
   * a URL when `renderingMode === 'js'`. Defaults to undefined so the
   * crawler silently skips the render pass when no pool is wired.
   */
  private readonly renderUrlHook?: (
    url: string,
    urlId: number | null,
    signal: AbortSignal,
  ) => Promise<{
    ok: boolean;
    html: string;
    timingMs: number;
    error?: string;
    screenshots?: { fullpage?: string; fold?: string; mobile?: string };
    lcp?: {
      selector: string;
      tagName: string;
      width: number;
      height: number;
      coverage: number;
      resourceUrl: string | null;
    } | null;
    mobileUsability?: {
      ok: boolean;
      overflowPx: number;
      hasViewportMeta: boolean;
    } | null;
    a11y?: {
      lowContrast: number;
      sampled: number;
      focusSuppressed: boolean;
      smallFont: number;
      tapTargetsSmall: number;
      tapTargetsSampled: number;
    } | null;
    /** Client-side routes the SPA reached during render (Bölüm 29). */
    spaRoutes?: string[];
    /** The document was replaced during the render (meta refresh / JS redirect) — the URL it ended on. */
    navigatedTo?: string | null;
  }>;

  constructor(
    config: CrawlConfig,
    db: ProjectDb,
    opts: {
      setOp?: (op: string) => void;
      parseHtml?: (
        html: string,
        pageUrl: string,
        opts: Parameters<typeof parseHtml>[2],
      ) => Promise<ReturnType<typeof parseHtml>>;
      writeFetchedUrl?: (
        payload: Parameters<ProjectDb['writeFetchedUrl']>[0],
      ) => Promise<{ urlId: number }>;
      recomputeIssues?: (
        definitions: ReadonlyArray<readonly [string, string]>,
      ) => Promise<void>;
      runDbPass?: (methodName: string) => Promise<void>;
      dbCall?: <T>(method: string, args: unknown[]) => Promise<T>;
      readWebhookCounts?: () => Promise<WebhookCounts>;
      /**
       * Optional Playwright-based renderer. When `config.renderingMode ===
       * 'js'`, the crawler invokes this hook after the HTTP fetch and
       * uses the post-JS DOM for link extraction. The desktop host wires
       * a managed BrowserPool here; CLI runs render-less unless the
       * caller injects one explicitly.
       *
       * The result may include screenshot paths (written by Playwright
       * to disk before this promise resolves) and an LCP candidate —
       * the crawler stores these via dbCall hooks. The host decides
       * which extras to compute via its own config.
       */
      renderUrl?: (
        url: string,
        urlId: number | null,
        signal: AbortSignal,
      ) => Promise<{
        ok: boolean;
        html: string;
        timingMs: number;
        error?: string;
        screenshots?: { fullpage?: string; fold?: string; mobile?: string };
        lcp?: {
          selector: string;
          tagName: string;
          width: number;
          height: number;
          coverage: number;
          resourceUrl: string | null;
        } | null;
        mobileUsability?: {
          ok: boolean;
          overflowPx: number;
          hasViewportMeta: boolean;
        } | null;
        a11y?: {
          lowContrast: number;
          sampled: number;
          focusSuppressed: boolean;
          smallFont: number;
          tapTargetsSmall: number;
          tapTargetsSampled: number;
        } | null;
        /** Client-side routes the SPA reached during render (Bölüm 29). */
        spaRoutes?: string[];
      }>;
      /**
       * Re-fetch exactly these URLs instead of walking the site from the
       * seed — the "Re-Spider" affordance when no crawl is running.
       *
       * Everything already in the project is pre-marked as seen, so a
       * re-spider costs one request per listed URL. Links found on those
       * pages that the project has never seen ARE followed, which is the
       * point: a page that gained a link should bring the new target into
       * the report rather than leaving a gap.
       */
      respiderSeeds?: string[];
      /**
       * This run continues an interrupted crawl (crash recovery) rather
       * than starting one. Suppresses the re-fetch-everything behaviour a
       * repeat Start normally triggers: the caller has already restored
       * the exact queue that was in flight, and re-reading the pages that
       * did complete would turn "carry on where you left off" into "crawl
       * the whole site again".
       */
      resumeOnly?: boolean;
      /**
       * Runs right after `start()` has wiped the project for a different
       * site (spider or list mode). The wipe empties `project_meta`, so a
       * host that stored its own per-project entries before calling
       * `start()` — the desktop's saved crawl config — writes them back
       * here; without it a project saved after its first crawl reopened
       * with default settings.
       */
      onProjectReset?: () => void;
    } = {},
  ) {
    super();
    this.respiderSeeds = opts.respiderSeeds ?? null;
    this.respiderSeedSet = new Set(opts.respiderSeeds ?? []);
    this.resumeOnly = opts.resumeOnly === true;
    this.onProjectReset = opts.onProjectReset ?? null;
    // The watchdog's operation label doubles as the progress phase shown
    // in the status bar; a new op resets the per-phase counters.
    const hostSetOp = opts.setOp ?? ((): void => undefined);
    this.setOp = (op: string): void => {
      this.phase = op;
      this.phaseDone = undefined;
      this.phaseTotal = undefined;
      hostSetOp(op);
    };
    this.parsePage =
      opts.parseHtml ??
      ((html, pageUrl, parseOpts) => Promise.resolve(parseHtml(html, pageUrl, parseOpts)));
    this.writeFetchedUrl =
      opts.writeFetchedUrl ?? ((payload) => Promise.resolve(this.db.writeFetchedUrl(payload)));
    this.recomputeIssues =
      opts.recomputeIssues ?? ((defs) => this.db.recomputeUrlsIssuesYielding(defs));
    this.runDbPass =
      opts.runDbPass ??
      ((method) => {
        const fn = (this.db as unknown as Record<string, unknown>)[method];
        if (typeof fn === 'function') (fn as () => void).call(this.db);
        return Promise.resolve();
      });
    this.dbCall =
      opts.dbCall ??
      (<T>(method: string, args: unknown[]) => {
        const fn = (this.db as unknown as Record<string, unknown>)[method];
        if (typeof fn !== 'function') {
          return Promise.reject(new Error(`unknown db method: ${method}`));
        }
        return Promise.resolve((fn as (...a: unknown[]) => T).apply(this.db, args));
      });
    this.readWebhookCounts =
      opts.readWebhookCounts ??
      (async () => ({
        summary: this.db.getSummary(),
        issues: this.db.getOverviewCounts().issues,
      }));
    this.renderUrlHook = opts.renderUrl;
    // Wave 9 — Resolve the active proxy. If a named profile is selected
    // and present in `proxyProfiles`, its URL wins over the legacy
    // `proxyUrl` field; if the named profile doesn't resolve we fall
    // back to `proxyUrl`, then to env vars (handled inside initHttpClient).
    const resolvedProxy = configuredProxyUrl(config);
    this.resolvedProxy = resolvedProxy;
    initHttpClient({ proxyOverride: resolvedProxy });
    this.config = config;
    // Captured now, before `start()` resolves the start URL and List /
    // Sitemap mode rewrite `startUrl` / `scope`: the credential boundary is
    // what the user typed, not where a redirect went.
    this.credentialSeedUrls = credentialSeeds(config);
    this.credentialIncludeSubdomains = config.mode === 'spider' && config.scope === 'all-subdomains';
    this.db = db;
    const concurrency = Math.max(1, Math.min(200, config.maxConcurrency));
    // Rate-limit (interval + intervalCap) intentionally NOT set on
    // the queue. p-queue's bucket-refill semantics interact poorly
    // with long-tailed response times: after the first burst lands
    // and slots free up, dispatch can stall for an entire bucket
    // before the next batch goes out — and on a 1 s/intervalCap=20
    // bucket the queue would freeze entirely once the first ~20
    // tasks completed. Throughput is now bounded purely by the
    // worker pool (concurrency × 1/avg_response), which on a slow
    // remote server gives the user the 5-10 URL/s they expect
    // instead of ~1 URL/s. config.maxRps is honoured indirectly via
    // maxConcurrency — users who need a hard RPS cap should drop
    // concurrency rather than trust per-second buckets.
    this.queue = new PQueue({ concurrency });
    // Track queue concurrency from the start so adaptive shrinkage
    // doesn't have to wait for the first reportRendererLag call to
    // materialise the running value.
    this.currentConcurrency = concurrency;
    // External probes run on a separate queue so slow third-party hosts
    // don't block the main crawl.
    this.externalQueue = new PQueue({
      concurrency: Math.max(2, Math.min(10, concurrency)),
    });
    // Compile include/exclude patterns once — an invalid pattern should
    // surface to the user as a crawler error, not a silent miss.
    this.includeRegexes = compilePatterns(config.includePatterns, (p, err) => {
      this.emit('error', `Invalid include pattern "${p}": ${err}`);
    });
    this.excludeRegexes = compilePatterns(config.excludePatterns, (p, err) => {
      this.emit('error', `Invalid exclude pattern "${p}": ${err}`);
    });
    // Case-folded once: the filter runs on every discovered URL.
    this.queryStringExceptions = new Set(
      (config.crawlQueryStringExceptions ?? [])
        .map((p) => p.trim().toLowerCase())
        .filter(Boolean),
    );
    const compiledRegexRewrites = compileUrlRegexRewrites(config.urlRegexRewrites, (p, err) => {
      this.emit('error', `Invalid URL regex rewrite "${p}": ${err}`);
    });
    this.urlRewrites = {
      stripWww: config.stripWww,
      forceHttps: config.forceHttps,
      lowercasePath: config.lowercasePath,
      trailingSlash: config.trailingSlash,
      keepQueryParams: config.keepQueryParams,
      sortQueryParams: config.sortQueryParams,
      collapseDuplicateSlashes: config.collapseDuplicateSlashes,
      // A hash-routed SPA identifies its pages only by the fragment, so
      // the same toggle that hooks the History API also has to stop
      // normalisation from collapsing `#/a` and `#/b` onto the shell.
      keepHashRoutes:
        config.renderingMode === 'js' && config.jsRender?.spaRouting === true,
      regexRewrites: compiledRegexRewrites,
    };
  }

  /**
   * URL passes the include/exclude filter when:
   *   - excludes: no pattern matches
   *   - includes: either the list is empty, or at least one matches
   *   - the crawl's start URL is always permitted (user explicitly asked for it)
   */
  private passesUrlFilter(url: string): boolean {
    if (url === this.config.startUrl) return true;
    for (const re of this.excludeRegexes) {
      if (re.test(url)) return false;
    }
    if (this.includeRegexes.length === 0) return true;
    return this.includeRegexes.some((re) => re.test(url));
  }

  /**
   * Spider → Crawl Behaviour "Crawl URLs with Query Strings". Off drops
   * parameterised pages before robots and before a request goes out, which
   * is the cheap way to stop a faceted navigation from spending the whole
   * URL budget on one listing wearing a thousand URLs.
   *
   * Three deliberate exemptions, each because dropping the URL would be
   * surprising rather than helpful:
   *   - the start URL, which the user typed themselves;
   *   - fixed-URL modes (List / Sitemap), where the supplied URLs *are*
   *     the crawl and no link-follow can run away;
   *   - subresource rows, because `style.css?v=7` is a cache-buster, not
   *     a facet, and losing it would silently break the CSS/JS audit.
   *
   * With exceptions configured, a URL is admitted only when *every*
   * parameter it carries is on the list — `?page=2` passes, but
   * `?page=2&color=red` does not. Any-match would defeat the point: a
   * facet URL nearly always carries the pagination parameter too.
   */
  private passesQueryStringFilter(item: QueueItem): boolean {
    if (this.config.crawlQueryStrings !== false) return true;
    if (item.url === this.config.startUrl) return true;
    if (item.resourceRow) return true;
    if (this.config.mode === 'list' || this.config.mode === 'sitemap') return true;
    let params: URLSearchParams;
    try {
      const u = new URL(item.url);
      // `?` with nothing after it is not a parameterised page.
      if (!u.search || u.search === '?') return true;
      params = u.searchParams;
    } catch {
      // Unparseable URLs are the invalid-link path's business, not ours.
      return true;
    }
    if (this.queryStringExceptions.size === 0) return false;
    for (const name of params.keys()) {
      if (!this.queryStringExceptions.has(name.toLowerCase())) return false;
    }
    return true;
  }

  /** URLs dropped by `passesQueryStringFilter`, reported at crawl end. */
  private queryStringsDropped = 0;

  /**
   * Classify a URL against the crawl-trap shapes, for storage on its row.
   * Returns the trap kind or null. Detection is independent of whether the
   * crawler acts on it - a faceted or calendar URL is still crawled, and
   * the flag is what makes it visible in the Crawl Trap filter.
   */
  private trapKind(url: string): string | null {
    if (this.calendarTraps.size > 0) {
      const key = calendarPatternKey(url);
      if (key && this.calendarTraps.has(key)) return 'calendar';
    }
    return detectUrlTrap(url, {
      maxRepeatedSegments: this.config.maxRepeatedPathSegments,
      maxQueryParams: this.config.maxQueryParams,
    });
  }

  /**
   * The only trap acted on at enqueue: a path segment repeated N+ times.
   * That shape is produced by a relative-href bug walking `/a/a/a/...` and
   * has no legitimate counterpart, so following it only burns budget on a
   * loop. Every other kind is crawled and merely flagged, because real
   * archive and filter pages are indistinguishable from the trap version.
   *
   * Drops are counted and reported once the crawl ends - never silent.
   */
  private isLoopTrap(url: string): boolean {
    const max = this.config.maxRepeatedPathSegments;
    if (!max || max <= 0) return false;
    return detectUrlTrap(url, { maxRepeatedSegments: max }) === 'repeated-segment';
  }

  /**
   * True for a URL the user asked for: the start URL, an entry of a List or
   * Sitemap crawl, a page picked for Re-Spider. The trap guards stop endless
   * link-following, which a fixed list cannot cause. Applied to one, they
   * left pages out of a crawl that reported itself complete: `/product/1965`
   * reads as a year.
   */
  private isRequested(url: string): boolean {
    return (
      url === this.config.startUrl ||
      this.config.mode !== 'spider' ||
      this.respiderSeedSet.has(url)
    );
  }

  /** URLs dropped by `isLoopTrap`, reported at the end of the crawl. */
  private loopTrapsDropped = 0;

  /**
   * Infinite date navigation ("next month" forever). One calendar page
   * looks like any other page, so the trap is recognised by behaviour:
   * pages sharing a date-URL shape (`calendarPatternKey`) that keep coming
   * back with the same near-empty content. Once a shape has produced
   * CALENDAR_TRAP_MIN_PAGES pages and CALENDAR_TRAP_SIMILAR_SHARE of them
   * are near-identical, it is flagged and no longer followed. A real event
   * calendar or a blog's monthly archive shows different content per
   * period and never trips it.
   */
  private static readonly CALENDAR_TRAP_MIN_PAGES = 20;
  private static readonly CALENDAR_TRAP_SIMILAR_SHARE = 0.8;
  /** SimHash bits two "same template, different month" pages may differ by. */
  private static readonly CALENDAR_TRAP_MAX_HAMMING = 6;
  private calendarStats = new Map<
    string,
    { pages: number; similar: number; base: string | null; urls: string[] }
  >();
  private calendarTraps = new Set<string>();
  private calendarTrapDropped = 0;
  /**
   * URLs counted as failed that stay pending for the end-of-crawl retry:
   * answered by bot protection / a rate limit (see `detectBotProtection`) or
   * by no response at all. Kept per URL so the retry neither counts a URL
   * as failed twice nor leaves it failed once it got through — a crawl
   * whose ten timed-out images all came back 200 still showed "Failed 10".
   */
  private pendingFailedUrls = new Set<string>();

  private isCalendarTrapped(url: string): boolean {
    if (this.calendarTraps.size === 0) return false;
    const key = calendarPatternKey(url);
    return key !== null && this.calendarTraps.has(key);
  }

  /** Feed one fetched 2xx HTML page into the calendar-trap detector. */
  private observeCalendarPage(url: string, simhash: string | null): void {
    const key = calendarPatternKey(url);
    if (!key || this.calendarTraps.has(key)) return;
    let st = this.calendarStats.get(key);
    if (!st) {
      // `base` is the first page's fingerprint; empty pages (no SimHash —
      // too little text) count as alike with each other.
      st = { pages: 0, similar: 0, base: simhash, urls: [] };
      this.calendarStats.set(key, st);
    }
    st.pages++;
    st.urls.push(url);
    const alike =
      st.pages === 1 ||
      (simhash === null && st.base === null) ||
      (simhash !== null &&
        st.base !== null &&
        hammingDistance(simhash, st.base) <= Crawler.CALENDAR_TRAP_MAX_HAMMING);
    if (alike) st.similar++;
    if (
      st.pages >= Crawler.CALENDAR_TRAP_MIN_PAGES &&
      st.similar / st.pages >= Crawler.CALENDAR_TRAP_SIMILAR_SHARE
    ) {
      this.calendarTraps.add(key);
      const urls = st.urls;
      this.calendarStats.delete(key);
      this.emit(
        'warn',
        `Crawl trap: ${urls.length} near-identical pages behind one date-navigation URL pattern ` +
          `(${urls[0]} …) — flagged` +
          (this.config.mode === 'spider' ? ', and further URLs of that pattern are not followed.' : '.'),
      );
      void this.dbCall<void>('markUrlTrap', [urls, 'calendar']).catch(() => {
        /* best-effort flag — the crawl itself is unaffected */
      });
    } else if (st.pages > Crawler.CALENDAR_TRAP_MIN_PAGES * 4 && st.similar / st.pages < 0.5) {
      // Plainly a real archive — stop tracking it so memory stays flat.
      this.calendarStats.delete(key);
    }
  }
  /**
   * Sitemap entries waiting to be crawled (Crawl Linked XML Sitemaps).
   * Held back until the link crawl has drained: seeding them up front put
   * every sitemap URL in the queue at depth 0, so pages the home page
   * links to were recorded at depth 0 instead of 1 and the depth report
   * read as flat. Fed after the link graph is complete, they only add
   * what links never reached — the orphans.
   */
  private deferredSitemapSeeds: string[] = [];

  /**
   * Drop URLs whose path extension matches any user-configured exclude
   * (e.g. `pdf`, `jpg`). The start URL is exempt — even if it ends in
   * `.pdf` we always crawl what the user explicitly asked for.
   * Extensions are case-folded; URLs without an extension always pass.
   */
  private passesExtensionFilter(url: string): boolean {
    if (url === this.config.startUrl) return true;
    const list = this.config.excludeExtensions;
    if (!list || list.length === 0) return true;
    let pathOnly: string;
    try {
      pathOnly = new URL(url).pathname;
    } catch {
      return true;
    }
    const dot = pathOnly.lastIndexOf('.');
    if (dot < 0 || dot < pathOnly.lastIndexOf('/')) return true;
    const ext = pathOnly.slice(dot + 1).toLowerCase();
    if (!ext) return true;
    return !list.some((e) => e.trim().replace(/^\./, '').toLowerCase() === ext);
  }

  async start(): Promise<void> {
    this.startedAt = Date.now();
    this.discoveredAtEnd = 0;
    this.stopped = false;
    this.running = true;

    // Mobile device mode: swap the base User-Agent to a smartphone UA before
    // ANY request goes out. Every request path (page fetch, robots.txt,
    // sitemap, start-URL probe, form login) reads `this.config.userAgent`, so
    // this single overwrite makes the whole crawl see the site's mobile
    // version on servers that vary HTML by UA. Per-host UA overrides still
    // win. The JS-render browser context is switched to a mobile viewport
    // separately in the desktop host (it builds the BrowserPool).
    if (this.config.deviceMode === 'mobile') {
      this.config = { ...this.config, userAgent: MOBILE_USER_AGENT };
    }

    this.setOp(`crawl:start:${this.config.startUrl}`);

    // New pages arrive with inlinks = 0 until the end-of-crawl pass runs, so
    // the orphan count is meaningless from here on (also for respider runs).
    await this.runDbPass('markInlinksStale');

    // Fire an immediate progress event so the UI can flip to "Running"
    // before we block on resolveStartUrl (which can spend several seconds
    // probing HTTPS then HTTP on unreachable hosts).
    this.emitProgress();

    // Surface DNS-tier escalations into the log panel so a user whose
    // system DNS is broken can see "fallback active" instead of a silent
    // recovery (or, worse, a silent recovery that they think didn't help).
    this.installDnsHook();

    // Environment diagnostics — proxy, CA bundle, TLS, runtime versions.
    // Logged once per crawl so support can tell at a glance whether a
    // user is behind a corporate proxy / antivirus HTTPS inspection / has
    // disabled TLS validation, all of which affect what crawls can reach.
    this.emitEnvDiagnostics();

    // V2 Faz 2 — establish an authenticated session before any fetch when
    // form-based login is configured. Best-effort; the crawl proceeds
    // either way. Runs for both spider and list mode.
    await this.runFormLogin();

    if (this.config.mode === 'list') {
      await this.startListMode();
      return;
    }

    if (this.config.mode === 'sitemap') {
      await this.startSitemapMode();
      return;
    }

    const startProbeT0 = Date.now();
    const start = await resolveStartUrl(
      this.config.startUrl,
      this.config.userAgent,
      5000,
      (info) => {
        this.emit(
          'debug',
          `resolveStartUrl: ${info.method} ${info.url} -> ${info.outcome}${
            info.detail ? ` (${info.detail})` : ''
          }`,
        );
      },
      { proxyOverride: this.resolvedProxy, rewrites: this.urlRewrites },
    );
    if (!start) {
      this.emit(
        'error',
        `Invalid start URL: ${this.config.startUrl} — neither https:// nor http:// responded within 5s. Check that the host is reachable from this machine (try opening it in a browser).`,
      );
      this.running = false;
      this.emitProgressFinal();
      // Without this the UI hangs in "Running" forever after a bad start URL.
      if (!this.stopped) {
      // Wave 6 — Clean completion clears the checkpoint so the next
      // app launch doesn't offer to "resume" a crawl that already
      // finished successfully.
      try {
        this.db.clearQueueCheckpoint();
      } catch {
        /* checkpoint table may not yet exist on very old DBs — ignore */
      }
      this.emit('done', this.db.getSummary());
    }
      return;
    }
    this.emit(
      'info',
      `Start URL resolved: ${this.config.startUrl} -> ${start} (in ${Date.now() - startProbeT0} ms)`,
    );
    // Persist the resolved URL back into the active config so scope checks,
    // progress events, and link classification all see the same canonical value.
    this.config = { ...this.config, startUrl: start };
    // `example.com` → `shop.example.com` is still the site the user named;
    // a start URL that redirected off-site is not, and gets no credentials.
    if (this.credentialSeedUrls.some((seed) => isSameCredentialSite(seed, start))) {
      this.trustCredentialSeeds([start]);
    }

    this.applyProcessPriority();
    this.startMemoryMonitor();

    // Fresh-start vs. refresh decision. A different start URL means a
    // different site, so the tables are wiped. The same start URL means
    // the user wants this site looked at again — existing rows are kept
    // and every one of them is re-fetched (see `hydrateFromDb`), because
    // a site that was fully crawled has no pending work left and would
    // otherwise finish instantly without touching a single page.
    //
    // A Re-Spider is exempt from both halves: it updates the rows the
    // user picked and must never wipe the project or re-point it at a
    // different seed, even if the start URL happens to resolve somewhere
    // new (a changed redirect would otherwise destroy the whole crawl
    // the user was looking at).
    // A crash-recovery resume is exempt from the re-fetch half only — it
    // is the same site, so the tables must survive.
    const previousStart = this.db.getMeta('startUrl');
    const isRespider = this.respiderSeeds !== null;
    const isSameSite = previousStart === start;
    // Wipe ONLY when this is genuinely a different site. Keep this
    // condition keyed on `isSameSite` rather than on `isRefresh` — a
    // resume or a re-spider is also "not a refresh", and resetting on
    // either would destroy the crawl the user is trying to continue.
    if (!isSameSite && !isRespider) {
      this.db.reset();
      this.db.setMeta('startUrl', start);
      this.onProjectReset?.();
    }
    // The missing-page probe describes the crawl that is starting; it is
    // re-run at the end (a stopped crawl simply has no verdict).
    if (!isRespider) this.db.setMeta(SOFT404_PROBE_META_KEY, '');
    const isRefresh = isSameSite && !isRespider && !this.resumeOnly;
    // Change markers describe the run that is starting now, so anything
    // a previous refresh flagged is cleared first. A wiped project has
    // nothing to clear, and a targeted re-spider clears only its own
    // seeds (done by the caller) so unrelated markers survive.
    if (isRefresh) {
      this.db.clearChangedFlags();
    }

    const origin = new URL(start).origin;
    // robots.txt + sitemap discovery used to block the crawl start
    // sequentially (~1–4 s before the first row appeared). Both now run
    // alongside the crawl. URLs of an origin whose robots.txt is still
    // loading wait in `robotsDeferred` (see `enqueue`) rather than being
    // let through, so nothing is fetched before its verdict exists. Both
    // promises are awaited at end-of-crawl so post-crawl recompute and
    // sitemap-derived issue counts use the full data set.
    const robotsPromise = this.config.respectRobotsTxt
      ? this.loadRobotsFor(origin, (r) => {
          if (!this.stopped) {
            this.robots = r;
            // robots.txt `Crawl-delay` (seconds). Cached once — the start
            // origin's directive applies for the crawl, matching the single
            // robots checker used for allow/deny.
            //
            // Opt-in (`respectCrawlDelay`, default off). The directive is not
            // part of RFC 9309; Google ignores it and Screaming Frog does not
            // implement it. Published values are usually stale copy-paste
            // (`Crawl-delay: 30` is common) and honouring them literally costs
            // hours per crawl. Either way we surface the directive so a slow
            // crawl is never unexplained — silently sleeping for 30 s per URL
            // with no feedback is the actual bug this replaces.
            const rd = r.getCrawlDelay();
            const declaredMs =
              typeof rd === 'number' && Number.isFinite(rd) && rd > 0
                ? Math.round(rd * 1000)
                : 0;
            this.robotsCrawlDelayMs = this.config.respectCrawlDelay ? declaredMs : 0;
            if (declaredMs > 0) {
              const secs = (declaredMs / 1000).toFixed(declaredMs % 1000 === 0 ? 0 : 1);
              this.emit(
                'warn',
                this.config.respectCrawlDelay
                  ? `robots.txt declares Crawl-delay: ${secs}s — honouring it caps this crawl at one request every ${secs}s. Turn off "Respect robots.txt Crawl-delay" in Settings to crawl at full speed.`
                  : `robots.txt declares Crawl-delay: ${secs}s — ignored (matches Google / Screaming Frog; not part of RFC 9309). Enable "Respect robots.txt Crawl-delay" in Settings to honour it.`,
              );
            }
          }
        }).then(() => undefined)
      : Promise.resolve();
    // Runs when auto-discovery is on OR the user supplied explicit sitemap
    // seed URLs — both are handled inside `discoverAndIngestSitemaps`, which
    // writes `sitemap_urls` exactly once (merged) to avoid the replace-all
    // race, and additionally enqueues the seed entries as crawl seeds.
    // Skipped for a targeted Re-Spider: the user asked for specific URLs
    // to be re-read, and every sitemap entry is already `seen`, so a
    // rediscovery pass would spend a second or two fetching XML that
    // cannot add a single fetch. The stored `sitemap_urls` rows survive
    // (nothing was reset), so sitemap-derived issue counts stay intact.
    const sitemapPromise =
      this.respiderSeeds === null &&
      (this.config.discoverSitemaps || this.config.seedSitemapUrls.length > 0)
        ? this.discoverAndIngestSitemaps(origin)
        : Promise.resolve();

    this.progressTimer = setInterval(() => this.emitProgress(), 500);

    // Memory-limit watchdog. When `memoryLimitMb > 0`, sample RSS every
    // 2 s; if the threshold is crossed, pause the crawler so pending
    // writes drain (PQueue.pause() lets in-flight tasks finish) and
    // surface a clear `warn`. Auto-resume once RSS drops back below 80 %
    // of the cap so a transient spike doesn't permanently halt the
    // crawl — matches the Settings → Memory limit field's documented
    // behaviour.
    if (this.config.memoryLimitMb > 0) {
      let autoPaused = false;
      // Samples spent waiting for RSS to fall back under `resumeAt`.
      // Pausing stops new fetches but releases nothing already retained —
      // the SQLite page cache, the worker isolates and `seen` dominate RSS
      // and do not shrink. So the resume condition can simply never be met,
      // and because a paused PQueue keeps `size > 0`, `queue.onIdle()` in
      // `start()` never resolves: the crawl sat at "Running" forever with
      // no way out but Stop. Give the spike a fair window, then finish the
      // crawl with what we have instead of hanging on it.
      let stuckSamples = 0;
      const limit = this.config.memoryLimitMb;
      const resumeAt = Math.floor(limit * 0.8);
      this.memoryWatchdogTimer = setInterval(() => {
        if (this.stopped) return;
        const rssMb = Math.round(process.memoryUsage().rss / (1024 * 1024));
        if (!autoPaused && !this.paused && rssMb >= limit) {
          this.emit(
            'warn',
            `Memory limit reached: RSS ${rssMb} MB ≥ ${limit} MB — crawler paused. ` +
              `Will resume automatically once RSS drops below ${resumeAt} MB.`,
          );
          autoPaused = true;
          stuckSamples = 0;
          this.pause();
        } else if (autoPaused && this.paused && rssMb < resumeAt) {
          this.emit(
            'info',
            `Memory dropped to ${rssMb} MB (< ${resumeAt} MB) — resuming crawler.`,
          );
          autoPaused = false;
          stuckSamples = 0;
          this.resume();
        } else if (autoPaused && this.paused) {
          stuckSamples++;
          if (stuckSamples >= MEMORY_STUCK_SAMPLES) {
            this.emit(
              'error',
              `Memory stayed at ${rssMb} MB (≥ ${resumeAt} MB) for ` +
                `${Math.round((MEMORY_STUCK_SAMPLES * 2000) / 60000)} minutes after the ` +
                'memory-limit pause. Most of it is memory the crawler cannot release ' +
                'while running, so waiting longer will not help — finishing the crawl ' +
                'with the URLs collected so far. Raise or clear the memory limit to ' +
                'crawl further.',
            );
            // Resume so the queue can drain to the terminal state, then
            // stop: leaving it paused would keep `onIdle()` unresolved.
            autoPaused = false;
            this.resume();
            this.stop();
          }
        }
      }, 2000);
    }

    // I-3 — Periodic materialised issue recompute while the crawl is
    // running. The post-crawl pass at the end will run a final clean
    // recompute; this keeps the sidebar's expensive issue counters
    // (dead external domain, duplicate URL post-norm, canonical chain
    // multi-hop) populated mid-crawl too. 30 s cadence is a deliberate
    // floor — these definitions execute multi-second self-joins on
    // large crawls and we don't want to hold the DB write lock more
    // than the crawler itself does.
    this.startIssueRecomputeTimer();
    this.startQueueCheckpointTimer();

    // Hydrate in-memory state from the DB so resume starts from the right
    // point; then queue whatever work is still pending.
    await this.hydrateFromDb({ refresh: isRefresh });

    try {
      // Wait for internal crawl first, then drain any external probes still
      // in flight or queued (externals may have been enqueued during internal).
      await this.drainCrawlQueue();
      await this.externalQueue.onIdle();
      // robots.txt + sitemap discovery may still be running — wait for
      // both before the post-crawl recompute so issue filters depending
      // on `sitemap_urls` (Non-Indexable in Sitemap, Non-200 in Sitemap)
      // see the full set, and so the robots checker is settled.
      await Promise.all([robotsPromise, sitemapPromise]);
      // Drain any internal-link "stubs": URLs discovered on a crawled
      // page but never themselves crawled — typically because they
      // were first found via a depth-N+1 path (rejected by maxDepth)
      // before a shallower path could enqueue them, or because robots
      // / scope filters had not loaded yet when the link was processed.
      // Without this loop the user would see "second Start finds +N
      // new URLs" even though the first crawl was supposed to be
      // complete; running until `getPendingInternalLinks()` stops
      // shrinking is what hydrateFromDb already does on resume —
      // doing it here moves the work into the first crawl so a
      // single Start finishes with everything reachable.
      let lastPending = -1;
      // Hard cap on iterations — with pathological filter sets the
      // pending list could plateau without dropping to 0; the
      // `lastPending === count` check stops us in that case, but a
      // numeric ceiling guards against any bug that lets the count
      // oscillate.
      const excludeNofollow = !this.config.followNofollow;
      this.setOp('post-crawl:drain-pending-stubs');
      for (let pass = 0; pass < 20 && !this.stopped; pass++) {
        // Honour `followNofollow` here too — without the filter the
        // drain would happily crawl URLs that the live link-follow
        // path explicitly skipped, ending up with a different result
        // than a "no drain" first crawl would produce.
        //
        // Through the host's DB hook rather than `this.db`: this is a
        // GROUP BY over every stored link, and running it on the main
        // thread froze the window for 81 s (then 168 s on the next
        // pass) at the end of a 62k-page crawl. On the writer worker it
        // also sees every per-URL write queued before it.
        const pending = await this.dbCall<{ url: string; depth: number }[]>(
          'getPendingInternalLinks',
          [{ excludeNofollow }],
        );
        if (pending.length === 0) break;
        if (pending.length === lastPending) break;
        lastPending = pending.length;
        for (const p of pending) {
          // Drop from `seen` first — these URLs were never actually
          // crawled, just stubbed; enqueue's seen-check would reject
          // them otherwise.
          this.enqueuePending(p);
        }
        await this.drainCrawlQueue();
        await this.externalQueue.onIdle();
      }
      // Sitemap URLs no link reached (see `deferredSitemapSeeds`). The
      // `seen` check inside enqueue drops everything already crawled, so
      // only orphans — and 404s the sitemap still lists — are fetched.
      if (this.deferredSitemapSeeds.length > 0 && !this.stopped) {
        const seeds = this.deferredSitemapSeeds;
        this.deferredSitemapSeeds = [];
        let queued = 0;
        for (const url of seeds) {
          if (this.seen.has(url)) continue;
          this.enqueue({ url, depth: 0 });
          queued++;
        }
        if (queued > 0) {
          this.emit('info', `Sitemap: ${queued} URL(s) not reached by links queued from the sitemap`);
          this.setOp('crawl:sitemap-orphans');
          await this.drainCrawlQueue();
          await this.externalQueue.onIdle();
        }
      }
    } finally {
      if (this.progressTimer) clearInterval(this.progressTimer);
      this.progressTimer = null;
      if (this.memoryWatchdogTimer) clearInterval(this.memoryWatchdogTimer);
      this.memoryWatchdogTimer = null;
      this.stopIssueRecomputeTimer();
      this.stopQueueCheckpointTimer();
    }

    // Post-crawl heavy lifting — shared with list mode via runPostCrawlPasses.
    // Each pass is gated by its config flag so users running tight time-budget
    // audits can skip steps they don't need, and each yields to the event loop
    // so IPC dispatch (logs:batch, progress, dataChanged) never starves.
    this.finishing = true;
    this.emitProgressFinal();
    await this.runPostCrawlPasses();
    const webhook = await this.buildWebhookPayload();
    this.running = false;
    this.finishing = false;
    // Say what the loop guard dropped. Silently shrinking a crawl is exactly
    // the kind of invisible behaviour that makes a missing page impossible
    // to explain afterwards.
    if (this.calendarTrapDropped > 0) {
      this.emit(
        'info',
        `Crawl trap guard: skipped ${this.calendarTrapDropped.toLocaleString()} URL(s) of a ` +
          'date-navigation pattern that only produced near-identical pages.',
      );
    }
    if (this.loopTrapsDropped > 0) {
      this.emit(
        'info',
        `Crawl trap guard: skipped ${this.loopTrapsDropped.toLocaleString()} URL(s) whose path repeated a ` +
          `segment ${this.config.maxRepeatedPathSegments}+ times (link loop).`,
      );
    }
    if (this.queryStringsDropped > 0) {
      const allowed = this.queryStringExceptions.size
        ? ` (kept URLs whose parameters are all in: ${[...this.queryStringExceptions].join(', ')})`
        : '';
      this.emit(
        'info',
        `Query-string filter: skipped ${this.queryStringsDropped.toLocaleString()} parameterised URL(s)` +
          `${allowed}. Turn on Spider → Crawl Behaviour → "Crawl URLs with Query Strings" to include them.`,
      );
    }
    this.stopMemoryMonitor();
    // Release per-URL dedup sets — at 1M URLs this is ~80–120 MB of string
    // heap that's no longer needed once the queue is drained.
    this.discoveredAtEnd = this.seen.size;
    this.seen.clear();
    this.externalSeen.clear();
    this.emitProgressFinal();
    this.setOp('idle');
    // Suppress 'done' if a stop() ran during teardown — otherwise the
    // zombie crawler's done-event clobbers the new crawl's UI state.
    if (!this.stopped) {
      this.emit('done', this.db.getSummary());
      if (webhook) this.fireWebhook(webhook);
    }
  }

  /**
   * Post-crawl analysis pipeline shared by spider and list mode. Each step is
   * a synchronous SQL pass that can take 1–3 s on a 1M-URL crawl; routing DB
   * passes through `runDbPass` / `recomputeIssues` dispatches them to the
   * writer-worker in the desktop host (CLI / tests fall back to inline), and
   * `yieldToEventLoop` between steps lets queued IPC (logs, progress,
   * dataChanged) get serviced so no window freezes. List mode used to run
   * these inline on the main thread and skipped boilerplate + manifest probes
   * — see rule 1.7 (root-cause perf, never mask by degrading UX).
   */
  private async runPostCrawlPasses(): Promise<void> {
    // Refresh the planner's statistics before anything else runs. Every
    // pass below is a correlated-subquery / self-join workload, and the
    // tables they read only reached their final size moments ago — the
    // plans SQLite would pick from stale (or absent) stats are the ones
    // that turn a sub-second pass into a multi-minute one.
    await yieldToEventLoop();
    await this.refreshPlannerStats();
    if (this.config.analyseInlinks) {
      await yieldToEventLoop();
      this.emit('info', 'Recomputing inlinks…');
      this.setOp('post-crawl:recompute-inlinks');
      await this.runDbPass('recomputeInlinks');
    }
    if (this.config.analyseLinkScore) {
      await yieldToEventLoop();
      this.emit('info', 'Computing internal link scores…');
      this.setOp('post-crawl:link-score');
      await this.runDbPass('recomputeLinkScore');
    }
    if (this.config.analyseRedirectChains) {
      await yieldToEventLoop();
      this.emit('info', 'Recomputing redirect chains…');
      this.setOp('post-crawl:recompute-redirect-chains');
      await this.runDbPass('recomputeRedirectChains');
    }
    if (this.config.analyseHreflang) {
      await yieldToEventLoop();
      this.emit('info', 'Recomputing hreflang analysis…');
      this.setOp('post-crawl:recompute-hreflang');
      await this.runDbPass('recomputeHreflangAnalysis');
      await yieldToEventLoop();
      this.setOp('post-crawl:recompute-hreflang-inconsistent');
      await this.runDbPass('recomputeHreflangInconsistent');
    }
    if (this.config.analyseDuplicates) {
      await yieldToEventLoop();
      this.emit('info', 'Clustering duplicates…');
      this.setOp('post-crawl:cluster-duplicates');
      // Through the host's DB hook — the writer worker on desktop — so the
      // SimHash + MinHash passes never run on the main thread.
      await this.runDuplicateClustering();

      // Template / boilerplate detection — runs alongside duplicate
      // clustering because both are content-similarity passes; surfaces the
      // repeated chrome (nav, footer, sidebar) that dilutes thin-content
      // detection. Memory-bounded, skipped when no body snapshots are stored.
      // Routed through dbCall (writer worker on desktop) rather than the
      // main-thread ProjectDb: the pass reads thousands of body snapshots
      // and its JS-string churn belongs off the UI-serving thread — a
      // main-thread run of this exact pass was the post-crawl V8 OOM
      // crash on macOS (Electron's 4 GB pointer-compression heap cap).
      await yieldToEventLoop();
      this.emit('info', 'Detecting boilerplate coverage…');
      this.setOp('post-crawl:boilerplate-coverage');
      try {
        const result = await this.dbCall<{
          sampled: number;
          boilerplateShingles: number;
          pagesAboveHighThreshold: number;
        }>('recomputeBoilerplateCoverage', []);
        if (result.sampled > 0) {
          this.emit(
            'info',
            `Boilerplate: ${result.boilerplateShingles} shared shingles across ${result.sampled} sampled pages; ${result.pagesAboveHighThreshold} page(s) > 50% template`,
          );
        }
      } catch (err) {
        this.emit(
          'error',
          new Error(
            `recomputeBoilerplateCoverage failed: ${err instanceof Error ? err.message : String(err)}`,
          ),
        );
      }
    }
    if (this.config.analysePagination) {
      await yieldToEventLoop();
      this.emit('info', 'Detecting pagination sequence gaps…');
      this.setOp('post-crawl:pagination-sequence');
      await this.runDbPass('recomputePaginationSequence');
    }
    await yieldToEventLoop();
    this.setOp('post-crawl:image-probes');
    await this.runImageSizeProbes();
    await yieldToEventLoop();
    this.setOp('post-crawl:tls-probes');
    await this.runTlsCertProbes();
    await yieldToEventLoop();
    this.setOp('post-crawl:manifest-probes');
    await this.runManifestProbes();
    await yieldToEventLoop();
    this.setOp('post-crawl:social-image-probes');
    await this.runSocialImageProbes();
    await yieldToEventLoop();
    this.setOp('post-crawl:mobile-parity');
    await this.runMobileParityProbes();
    await yieldToEventLoop();
    this.setOp('post-crawl:pdf-probes');
    await this.runPdfMetadataProbes();
    await yieldToEventLoop();
    this.setOp('post-crawl:soft-404-probe');
    await this.runSoft404Probe();
    await yieldToEventLoop();
    this.setOp('post-crawl:performance-budget');
    await this.runBudgetPass();
    if (this.config.analyseIssues) {
      await yieldToEventLoop();
      this.emit('info', 'Materialising issue counters…');
      this.setOp('post-crawl:materialise-issues');
      // Last of the analysis passes on purpose: Broken Image, Large Image,
      // Slow Image and the share-card size checks read the image / social
      // probe results above. Materialised before them, those counters
      // stayed at zero after every fresh crawl.
      //
      // Route through the injected hook — in the desktop host this
      // dispatches to the writer-worker, keeping the 70+ correlated
      // subqueries off the main thread. CLI / tests fall back to
      // running inline via `db.recomputeUrlsIssuesYielding`.
      await this.recomputeIssues(EXPENSIVE_ISSUE_DEFINITIONS);
    }
    // Once more for the project as it will be browsed and saved: the
    // passes above filled whole columns (clusters, chains, inlinks) that
    // the first refresh saw empty.
    await yieldToEventLoop();
    await this.refreshPlannerStats();
    // Fold the WAL back into the main DB file now that the write burst
    // is over. wal_autocheckpoint bounds WAL growth *during* the crawl;
    // this TRUNCATE pass reclaims the file afterwards so the project
    // on disk is compact and the first post-crawl reader queries don't
    // pay WAL-frame lookup overhead. Matters double on macOS/APFS
    // where checkpoint fsyncs are the expensive operation — better one
    // deliberate pass here than implicit ones during the next crawl.
    await yieldToEventLoop();
    this.setOp('post-crawl:wal-checkpoint');
    try {
      await this.dbCall<void>('walCheckpoint', []);
    } catch {
      /* non-fatal — a reader mid-query can block the checkpoint */
    }
  }

  /** Full re-analysis of the query planner's statistics, on the DB worker. */
  private async refreshPlannerStats(): Promise<void> {
    this.setOp('post-crawl:optimize');
    try {
      await this.dbCall<void>('analyze', []);
    } catch {
      /* statistics are an optimisation, never a correctness input */
    }
  }

  /**
   * Body of the crawl-finished webhook, or null when none is configured or
   * the crawl was stopped. Read BEFORE `done` is announced: from then on the
   * user may open another project or press Clear, and a read that takes
   * seconds on a worker would report that project's numbers, or none.
   */
  private async buildWebhookPayload(
    startUrl = this.config.startUrl,
  ): Promise<WebhookPayload | null> {
    if (this.stopped || !this.config.webhookUrl?.trim()) return null;
    const finishedAt = new Date().toISOString();
    const durationMs = Date.now() - this.startedAt;
    this.setOp('post-crawl:webhook-counts');
    try {
      const { summary, issues } = await this.readWebhookCounts();
      return { finishedAt, startUrl, durationMs, summary, issues };
    } catch (err) {
      this.emit('webhook', {
        ok: false,
        message: `Webhook skipped: the crawl's results could not be read (${err instanceof Error ? err.message : String(err)})`,
      });
      return null;
    }
  }

  /**
   * Fire-and-forget webhook poster. Configured via `webhookUrl`; empty
   * string disables. Failures are surfaced via the `webhook` event — never
   * thrown — so a 500 from a misconfigured Slack hook can't break the
   * crawl teardown.
   */
  private fireWebhook(payload: WebhookPayload): void {
    const url = this.config.webhookUrl?.trim();
    if (!url) return;
    this.webhookDelivery = this.deliverWebhook(url, payload).catch(() => {
      /* best-effort: a throwing listener must not reject the waiter */
    });
  }

  private async deliverWebhook(url: string, payload: WebhookPayload): Promise<void> {
    let ok = false;
    let message: string;
    try {
      // Lazy import to avoid pulling fetch-via-undici at module load on
      // CLI-only paths that never enable the webhook.
      const [{ postWebhookMessage }, { buildCrawlCompleteNotice }] = await Promise.all([
        import('./webhook.js'),
        import('./webhook-format.js'),
      ]);
      const res = await postWebhookMessage(
        url,
        this.config.webhookFormat,
        { ...payload },
        buildCrawlCompleteNotice(payload),
      );
      ok = res.ok;
      // Origin only. A Slack / Discord / Zapier incoming-webhook URL is
      // bearer-equivalent — anyone holding it can post as the user — and
      // this line lands in the on-disk log, the very file users are told
      // to send to support.
      message = res.ok
        ? `Webhook (${res.format}) posted to ${redactUrlSecrets(url)} (${res.status} in ${res.durationMs} ms)`
        : `Webhook (${res.format}) to ${redactUrlSecrets(url)} failed: ${res.status ?? 'no response'} — ` +
          res.detail.replace(/\s+/g, ' ').trim().slice(0, 200);
    } catch (err) {
      message = `Webhook failed: ${err instanceof Error ? err.message : String(err)}`;
    }
    this.emit('webhook', { ok, message });
  }

  /**
   * Resolves once the crawl-finished webhook has been answered or has failed
   * (at most the POST's 10 s timeout); immediately when none was sent. A
   * host that exits right after the crawl — the CLI — awaits this, or the
   * POST dies with the process.
   */
  webhookSettled(): Promise<void> {
    return this.webhookDelivery ?? Promise.resolve();
  }

  /**
   * Wrapper around `db.recomputeDuplicateClusters` that surfaces the
   * cluster count as an `info` event so the user can see the post-crawl
   * pass actually fired. Threshold = 0 disables clustering.
   */
  private async runDuplicateClustering(): Promise<void> {
    const threshold = this.config.nearDuplicateHammingThreshold;
    const similarity = this.config.nearDuplicateSimilarity ?? 0;
    if ((!threshold || threshold <= 0) && similarity <= 0) return;
    try {
      const { clusters, clusteredUrls } = await this.dbCall<{
        clusters: number;
        clusteredUrls: number;
      }>('recomputeDuplicateClusters', [
        threshold > 0 ? threshold : -1,
        this.config.duplicatesOnlyIndexable,
        similarity,
      ]);
      if (clusters > 0) {
        this.emit(
          'info',
          `Duplicates: ${clusters} near-duplicate clusters across ${clusteredUrls} URLs ` +
            `(SimHash hamming ≤ ${threshold}, text similarity ≥ ${similarity}%)`,
        );
      }
    } catch (err) {
      this.emit(
        'error',
        new Error(
          `recomputeDuplicateClusters failed: ${err instanceof Error ? err.message : String(err)}`,
        ),
      );
    }
  }

  /**
   * Post-crawl HEAD probe over images (internal + external) so the DB knows
   * their byte size for the "Large Image" issue and their status for the
   * "Broken Image src" issue (incl. dead external/CDN images). HEAD-only —
   * no body download — so cost is one round-trip per image. Concurrency is
   * bounded by the same setting as the main crawl; failures are silent
   * (probe_status stays null and the issue check skips them).
   */
  /**
   * Shared pacing + progress for the post-crawl probe phases.
   *
   * Each of these loops fires one network request per row over a fixed
   * worker pool, and every one of them used to do so with no spacing and
   * no output between "Probing N…" and "complete". On a site with 16 k
   * images that is a half-hour of silence during which the URL counters
   * cannot move — the crawl reads as wedged — and the burst (up to 20
   * concurrent with zero delay, ignoring the crawl's own `maxRps`) is
   * what makes the host start timing those requests out in the first
   * place, which is what made the phase take half an hour.
   *
   * Call once per item, right after the bounds check: it honours the
   * configured rate limit and emits a progress line on a fixed cadence.
   */
  private static readonly PROBE_PROGRESS_INTERVAL_MS = 15_000;

  private async probeTick(state: ProbeProgress): Promise<void> {
    state.started++;
    this.phaseDone = state.started;
    this.phaseTotal = state.total;
    // Throttled like every other progress emit, so the status bar's
    // "Measuring images 3,470 / 20,000" ticks without flooding IPC.
    this.emitProgress();
    const now = Date.now();
    if (now - state.lastEmitAt >= Crawler.PROBE_PROGRESS_INTERVAL_MS) {
      state.lastEmitAt = now;
      this.emit('info', `${state.label}: ${state.started}/${state.total}…`);
    }
    // Same gate the crawl loop uses. `maxRps` is a politeness setting the
    // user configured for this host; a probe is a request like any other.
    await this.acquireRateSlot();
  }

  private newProbeWriteBuffer(): ProbeWriteBuffer {
    return new ProbeWriteBuffer(
      (writes) => this.dbCall<void>('applyProbeWrites', [writes]),
      (err) =>
        this.emit(
          'debug',
          `probe result batch not stored: ${err instanceof Error ? err.message : String(err)}`,
        ),
    );
  }

  private newProbeProgress(label: string, total: number): ProbeProgress {
    return { label, total, started: 0, lastEmitAt: Date.now() };
  }

  private async runImageSizeProbes(): Promise<void> {
    if (!this.config.probeImageSizes) return;
    if (this.stopped) return;
    let unprobed: { id: number; src: string }[] = [];
    try {
      unprobed = this.db.unprobedImages(20_000, this.config.crawlImageVariants);
    } catch (err) {
      this.emit(
        'info',
        `image-size probe skipped (DB query failed): ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return;
    }
    if (unprobed.length === 0) return;
    this.emit('info', `Probing ${unprobed.length} image size(s)…`);

    const concurrency = Math.max(1, Math.min(this.config.maxConcurrency, 20));
    let cursor = 0;
    let probed = 0;
    let large = 0;
    const threshold = Math.max(1, this.config.largeImageBytes);

    const writes = this.newProbeWriteBuffer();
    const progress = this.newProbeProgress('Image probe', unprobed.length);
    const worker = async (): Promise<void> => {
      while (!this.stopped) {
        const idx = cursor++;
        if (idx >= unprobed.length) return;
        const entry = unprobed[idx];
        if (!entry) return;
        await this.probeTick(progress);
        // SSRF guard — same as probeExternal: an image `src` can point at an
        // internal address just as a link can.
        if (isPrivateHost(entry.src) && !isPrivateHost(this.config.startUrl)) {
          writes.push({ method: 'setImageSize', args: [entry.id, null, 0] });
          continue;
        }
        let result: ImageProbeResult | null = null;
        let headErr: unknown;
        try {
          result = await this.fetchImageHeaders(entry.src, 'HEAD');
        } catch (err) {
          headErr = err;
        }
        // Confirm a HEAD error with a GET, as the external-link checker
        // does: CDNs and WAFs answer HEAD with 403 / 405 / 5xx (or drop it)
        // for an image a GET serves fine, and some servers route GET only.
        // A redirect loop or a DNS / connect failure won't change on GET.
        // A 2xx HEAD without Content-Length (chunked — Cloudflare answers
        // image HEADs this way) says nothing about size; the GET measures
        // the body instead.
        const retry = result
          ? (result.status >= 400 && result.status !== IMAGE_REDIRECT_LIMIT_STATUS) ||
            (result.status >= 200 && result.status < 300 && result.length === null)
          : !isHardTransportError(headErr);
        if (retry && !this.stopped) {
          try {
            result = await this.fetchImageHeaders(entry.src, 'GET');
          } catch {
            // Keep the HEAD answer, if there was one.
          }
        }
        if (!result) {
          // Mark with status 0 so we don't re-probe on the next crawl.
          writes.push({ method: 'setImageSize', args: [entry.id, null, 0] });
          continue;
        }
        writes.push({ method: 'setImageSize', args: [entry.id, result.length, result.status] });
        if (result.length !== null && result.length > threshold) large++;
        probed++;
      }
    };

    const workers: Promise<void>[] = [];
    for (let i = 0; i < concurrency; i++) workers.push(worker());
    await Promise.all(workers);
    await writes.flush();
    this.emit(
      'info',
      `Image probe complete: ${probed} sized, ${large} > ${(threshold / 1024).toFixed(0)} KB`,
    );
  }

  /**
   * Status and Content-Length of an image, redirects followed by hand so
   * the SSRF guard covers every Location — a public image can 30x to an
   * internal address; that hop is not requested and its 3xx is recorded
   * instead. Each request after the first HEAD (a redirect hop, the GET
   * retry) waits for its own `maxRps` slot, and each has its own timeout.
   * The body is read only by a GET whose 2xx answer has no Content-Length,
   * to measure it. Throws on a transport failure.
   */
  private async fetchImageHeaders(src: string, method: 'HEAD' | 'GET'): Promise<ImageProbeResult> {
    const timeoutMs = Math.max(2_000, this.config.requestTimeoutMs / 2);
    let url = src;
    for (let hop = 0; ; hop++) {
      if (method === 'GET' || hop > 0) await this.acquireRateSlot();
      // Only send the crawl's auth/custom headers inside the credential
      // boundary; third-party / CDN image URLs (and every redirect hop to
      // one) must not receive the start site's creds.
      const trusted = this.credentialsAllowed(url);
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), timeoutMs);
      let res: Awaited<ReturnType<typeof undiciFetch>>;
      try {
        res = await undiciFetch(url, {
          method,
          headers: defaultRequestHeaders(
            this.resolveUserAgent(url),
            this.config.acceptLanguage,
            trusted ? this.config.customHeaders : {},
            trusted ? this.config.auth : undefined,
          ),
          redirect: 'manual',
          signal: controller.signal,
        });
      } catch (err) {
        clearTimeout(timeout);
        throw err;
      }
      const status = res.status;
      const lenStr = res.headers.get('content-length');
      const location = status >= 300 && status < 400 ? res.headers.get('location') : null;
      if (!location && method === 'GET' && lenStr === null && status >= 200 && status < 300) {
        // Chunked answer: the size is only in the body. Measured under the
        // same timeout, so a stalled stream ends as "unknown size".
        try {
          return { status, length: await countBodyBytes(res, ABSOLUTE_BODY_CAP_BYTES) };
        } finally {
          clearTimeout(timeout);
        }
      }
      clearTimeout(timeout);
      // HEAD has no body (undici still wants 1xx/204 drained); otherwise
      // the headers carry the size.
      try {
        await res.body?.cancel();
      } catch {
        /* ignore */
      }
      if (!location) {
        const len = lenStr !== null ? Number.parseInt(lenStr, 10) : NaN;
        return { status, length: Number.isFinite(len) && len >= 0 ? len : null };
      }
      let next: string;
      try {
        next = new URL(location, url).toString();
      } catch {
        return { status, length: null };
      }
      if (isPrivateHost(next) && !isPrivateHost(this.config.startUrl)) {
        return { status, length: null };
      }
      // Browsers give up after 20 redirects; so does the probe.
      if (hop >= 20) return { status: IMAGE_REDIRECT_LIMIT_STATUS, length: null };
      url = next;
    }
  }

  /**
   * Post-crawl TLS handshake probe. Walks unique HTTPS hosts crawled,
   * opens one TLS connection per host, persists the peer cert details
   * for the SSL audit issues. Concurrency is small (4) because most
   * crawls have at most a few unique hosts and the cost is dominated by
   * the handshake round-trip, not throughput.
   */
  /**
   * Post-crawl pass: GET each declared `<link rel="manifest">` URL once
   * and stamp parsed fields onto every URL that referenced it. Manifest
   * URLs are usually site-wide singletons (one fetch covers thousands
   * of pages) so concurrency is small. Failures store an error string
   * in the per-URL `manifest_json` column so the next crawl re-probes.
   */
  private async runManifestProbes(): Promise<void> {
    if (!this.config.probeManifestJson) return;
    if (this.stopped) return;
    let urls: string[] = [];
    try {
      urls = this.db.unprobedManifestUrls(2_000);
    } catch (err) {
      this.emit(
        'info',
        `manifest probe skipped (DB query failed): ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return;
    }
    if (urls.length === 0) return;
    this.emit('info', `Probing ${urls.length} web manifest(s)…`);

    const { probeManifest } = await import('./manifest-probe.js');
    const concurrency = 4;
    let cursor = 0;
    let probed = 0;
    let failed = 0;

    const writes = this.newProbeWriteBuffer();
    const progress = this.newProbeProgress('Manifest probe', urls.length);
    const worker = async (): Promise<void> => {
      while (!this.stopped) {
        const idx = cursor++;
        if (idx >= urls.length) return;
        const url = urls[idx];
        if (!url) return;
        await this.probeTick(progress);
        try {
          const result = await probeManifest(url, {
            userAgent: this.resolveUserAgent(url),
            acceptLanguage: this.config.acceptLanguage,
            ...this.scopedCredentials(),
          });
          writes.push({
            method: 'setManifestForReferrers',
            args: [
              {
                manifestUrl: url,
                rawJson: result.error ? null : result.rawJson,
                themeColor: result.themeColor,
                shortName: result.shortName,
                display: result.display,
                scope: result.scope,
                iconCount: result.iconCount,
              },
            ],
          });
          if (result.error) failed++;
          probed++;
        } catch {
          failed++;
        }
      }
    };

    const workers: Promise<void>[] = [];
    for (let i = 0; i < concurrency; i++) workers.push(worker());
    await Promise.all(workers);
    await writes.flush();
    this.emit(
      'info',
      `Manifest probe complete: ${probed - failed}/${probed} parsed, ${failed} failed`,
    );
  }

  /**
   * Site-level soft-404 check. Asks for one page that cannot exist and
   * looks at the answer: a 2xx (directly or after redirects) means every
   * broken link on the site also "works" — search engines file those as
   * soft 404s, and the 4xx reports here stay empty however many links are
   * dead. One request, never stored as a URL row: the result is a notice
   * about the site, not a page issue, so no crawled page is flagged.
   *
   * Only an unambiguous answer counts. A page that marks itself noindex
   * (meta, `X-Robots-Tag`, or a script writing the meta — Google's advice
   * for single-page apps) or moves on via meta refresh / JS redirect is
   * handling the case; auth walls, bot challenges, 5xx and timeouts say
   * nothing about it. Spider mode only — a list or sitemap crawl is not a
   * crawl of one site.
   */
  private async runSoft404Probe(): Promise<void> {
    if (this.config.mode !== 'spider' || this.stopped) return;
    let probeUrl: string;
    try {
      const start = new URL(this.config.startUrl);
      if (start.protocol !== 'http:' && start.protocol !== 'https:') return;
      // Resolved against the start URL, so a crawl scoped to /blog/ probes
      // /blog/<token> rather than a path outside its scope.
      const token = Math.random().toString(36).slice(2, 12);
      probeUrl = new URL(`freecrawl-404-check-${token}`, start).href;
    } catch {
      return;
    }
    if (this.config.respectRobotsTxt && !(await this.robotsAllowsSettled(probeUrl))) return;

    const controller = new AbortController();
    const timer = abortAfter(controller, this.config.requestTimeoutMs);
    let verdict: { status: number; finalUrl: string | null } | null = null;
    try {
      let url = probeUrl;
      for (let hop = 0; hop <= 5; hop++) {
        const res = await this.fetchWithRetry(url, controller.signal, timer);
        const status = res.status;
        if (status >= 300 && status < 400) {
          const location = res.headers.get('location');
          await res.body?.cancel().catch(() => undefined);
          // A hop to a captcha / waiting room says nothing about 404s either.
          if (!location || detectBotProtection(status, res.headers)) break;
          url = new URL(location, url).href;
          continue;
        }
        if (status < 200 || status >= 300) {
          await res.body?.cancel().catch(() => undefined);
          break;
        }
        const xRobots = res.headers.get('x-robots-tag');
        if (
          xRobots &&
          xRobotsTagDirectives(xRobots, robotsUserAgentToken(this.config.userAgent)).noindex
        ) {
          await res.body?.cancel().catch(() => undefined);
          break;
        }
        const type = (res.headers.get('content-type') ?? '').toLowerCase();
        if (type && !type.includes('html')) {
          // A file served for any path is still a 2xx for a missing page.
          await res.body?.cancel().catch(() => undefined);
          verdict = { status, finalUrl: url === probeUrl ? null : url };
          break;
        }
        const read = await readBodyCapped(res, this.config.maxFileSizeBytes);
        if (read.overCap) break;
        const html = new TextDecoder().decode(read.bytes);
        const page = parseHtml(html, url);
        if (page.hasNoindex || page.jsNoindexWrite || page.metaRefresh || page.jsRedirectUrl) break;
        // A bot challenge answers every path alike — says nothing about 404s.
        if (detectChallengePage(status, page.title, page.wordCount, html)) break;
        verdict = { status, finalUrl: url === probeUrl ? null : url };
        break;
      }
    } catch {
      /* inconclusive — timeouts and network errors say nothing about 404 handling */
    } finally {
      timer.clear();
    }
    if (!verdict) return;
    this.emit(
      'warn',
      `Soft 404: ${probeUrl} (a page that does not exist) answered ${verdict.status}` +
        (verdict.finalUrl ? ` after redirecting to ${verdict.finalUrl}` : '') +
        ' instead of 404 — broken links on this site look like working pages.',
    );
    try {
      await this.dbCall<void>('setMeta', [
        SOFT404_PROBE_META_KEY,
        JSON.stringify({ url: probeUrl, ...verdict }),
      ]);
    } catch {
      /* the notice is best-effort; the crawl results are unaffected */
    }
  }

  /**
   * V2 Faz 16 #1 — Post-crawl social-image dimension probe. Ranged-GETs
   * each distinct `og:image` / `twitter:image` (heavily deduplicated —
   * usually a handful per site), reads its pixel width × height from the
   * header, and stamps them onto every referencing page. Feeds the
   * social-card aspect-ratio issue filters. Undecodable / failed fetches
   * record 0×0 so the image isn't re-probed on the next crawl.
   */
  private async runSocialImageProbes(): Promise<void> {
    if (!this.config.probeSocialImages) return;
    if (this.stopped) return;
    let urls: string[] = [];
    try {
      urls = this.db.unprobedSocialImageUrls(5_000);
    } catch (err) {
      this.emit(
        'info',
        `social-image probe skipped (DB query failed): ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return;
    }
    if (urls.length === 0) return;
    this.emit('info', `Probing ${urls.length} social image(s)…`);

    const { probeSocialImageDimensions } = await import('./social-image-probe.js');
    const concurrency = Math.max(1, Math.min(this.config.maxConcurrency, 8));
    let cursor = 0;
    let decoded = 0;

    const writes = this.newProbeWriteBuffer();
    const progress = this.newProbeProgress('Social image probe', urls.length);
    const worker = async (): Promise<void> => {
      while (!this.stopped) {
        const idx = cursor++;
        if (idx >= urls.length) return;
        const src = urls[idx];
        if (!src) return;
        await this.probeTick(progress);
        let dims: { width: number; height: number } | null = null;
        try {
          dims = await probeSocialImageDimensions(src, {
            userAgent: this.resolveUserAgent(src),
            acceptLanguage: this.config.acceptLanguage,
            ...this.scopedCredentials(),
          });
        } catch {
          dims = null;
        }
        // 0×0 marks "probed but undecodable" so the row leaves the
        // unprobed set and we don't re-fetch a broken image next crawl.
        writes.push({
          method: 'setSocialImageDimsForReferrers',
          args: [{ src, width: dims?.width ?? 0, height: dims?.height ?? 0 }],
        });
        if (dims) decoded++;
      }
    };

    const workers: Promise<void>[] = [];
    for (let i = 0; i < concurrency; i++) workers.push(worker());
    await Promise.all(workers);
    await writes.flush();
    this.emit(
      'info',
      `Social-image probe complete: ${decoded}/${urls.length} dimensions read`,
    );
  }

  /**
   * V2 Faz 16 — extract document metadata (title / author / page count /
   * creation date / producer) from internal PDFs. Mirrors the manifest /
   * social-image probe shape, but PDFs are their own URL rows so each
   * result is a plain per-row update (no fan-out). Small concurrency pool;
   * each probe is ranged + best-effort so one bad PDF never aborts the
   * pass. `pdf_probe_status` records 1 / 0 / negative so a probed PDF
   * drops out of `unprobedPdfUrls` and isn't re-fetched on the next crawl.
   */
  /**
   * Mobile-vs-desktop parity: re-fetch a sample of indexable pages with
   * the opposite user agent and diff the SEO fields against what the
   * crawl stored. Opt-in (`probeMobileParity`) because it re-downloads
   * every sampled page.
   */
  private async runMobileParityProbes(): Promise<void> {
    if (!this.config.probeMobileParity) return;
    if (this.stopped) return;
    let pages: ReturnType<ProjectDb['pagesForMobileParity']> = [];
    try {
      pages = this.db.pagesForMobileParity(this.config.mobileParitySample);
    } catch (err) {
      this.emit(
        'info',
        `mobile-parity probe skipped (DB query failed): ${err instanceof Error ? err.message : String(err)}`,
      );
      return;
    }
    if (pages.length === 0) return;
    const alternateKind: 'mobile' | 'desktop' =
      this.config.deviceMode === 'mobile' ? 'desktop' : 'mobile';
    const userAgent = alternateKind === 'mobile' ? MOBILE_USER_AGENT : BROWSER_FALLBACK_UA;
    this.emit('info', `Mobile-parity probe: re-fetching ${pages.length} page(s) as ${alternateKind}…`);
    const { fetchForParity, diffParity } = await import('./mobile-parity-probe.js');
    const concurrency = Math.max(1, Math.min(this.config.maxConcurrency, 4));
    let cursor = 0;
    let mismatches = 0;
    const writes = this.newProbeWriteBuffer();
    const progress = this.newProbeProgress('Mobile-parity probe', pages.length);
    const parseOpts = {
      includeSubdomains: this.config.scope === 'all-subdomains',
      cdnHosts: this.config.cdnHosts,
      customSearchTerms: this.config.customSearchTerms,
      urlRewrites: this.urlRewrites,
      customExtractionRules: this.config.customExtractionRules,
      contentAreaSelector: this.config.contentAreaSelector,
      excludeLinkPositions: this.config.excludeLinkPositions,
      excludeLinkSelectors: this.config.excludeLinkSelectors,
    };
    const worker = async (): Promise<void> => {
      while (!this.stopped) {
        const idx = cursor++;
        if (idx >= pages.length) return;
        const src = pages[idx];
        if (!src) return;
        await this.probeTick(progress);
        const fetched = await fetchForParity(src.url, userAgent, {
          acceptLanguage: this.config.acceptLanguage,
          ...this.scopedCredentials(),
        });
        let page: ParsedPage | null = null;
        if (fetched.html) {
          try {
            page = await this.parsePage(fetched.html, src.url, parseOpts);
          } catch {
            page = null;
          }
        }
        const diff = diffParity(
          {
            status: src.status_code,
            title: src.title,
            h1: src.h1,
            metaDescription: src.meta_description,
            canonical: src.canonical,
            metaRobots: src.meta_robots,
            wordCount: src.word_count,
            outlinks: src.outlinks,
          },
          {
            status: fetched.status,
            page,
            outlinks: page
              ? (this.config.storeNofollowLinks
                  ? page.links
                  : page.links.filter((l) => !l.rel?.includes('nofollow'))
                ).length
              : undefined,
          },
          alternateKind,
        );
        if (diff) mismatches++;
        writes.push({ method: 'setMobileParity', args: [src.url, diff] });
      }
    };
    const workers: Promise<void>[] = [];
    for (let i = 0; i < concurrency; i++) workers.push(worker());
    await Promise.all(workers);
    await writes.flush();
    this.emit('info', `Mobile-parity probe complete: ${mismatches}/${pages.length} page(s) differ`);
  }

  private async runPdfMetadataProbes(): Promise<void> {
    if (!this.config.probePdfMetadata) return;
    if (this.stopped) return;
    let urls: string[] = [];
    try {
      urls = this.db.unprobedPdfUrls(2_000);
    } catch (err) {
      this.emit(
        'info',
        `PDF metadata probe skipped (DB query failed): ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return;
    }
    if (urls.length === 0) return;
    this.emit('info', `Probing ${urls.length} PDF(s) for metadata…`);

    const { probePdfMetadata } = await import('./pdf-probe.js');
    const concurrency = Math.max(1, Math.min(this.config.maxConcurrency, 6));
    let cursor = 0;
    let withMeta = 0;
    let failed = 0;

    const writes = this.newProbeWriteBuffer();
    const progress = this.newProbeProgress('PDF probe', urls.length);
    const worker = async (): Promise<void> => {
      while (!this.stopped) {
        const idx = cursor++;
        if (idx >= urls.length) return;
        const url = urls[idx];
        if (!url) return;
        await this.probeTick(progress);
        try {
          const result = await probePdfMetadata(url, {
            userAgent: this.resolveUserAgent(url),
            acceptLanguage: this.config.acceptLanguage,
            ...this.scopedCredentials(),
          });
          const hasMeta =
            result.title !== null ||
            result.author !== null ||
            result.pageCount !== null ||
            result.creationDate !== null ||
            result.producer !== null;
          // 1 = metadata found, 0 = probed-but-empty, -1 = fetch/parse error.
          const status = result.error ? -1 : hasMeta ? 1 : 0;
          writes.push({
            method: 'setPdfMetadata',
            args: [
              {
                url,
                title: result.title,
                author: result.author,
                pageCount: result.pageCount,
                creationDate: result.creationDate,
                producer: result.producer,
                status,
              },
            ],
          });
          if (result.error) failed++;
          else if (hasMeta) withMeta++;
        } catch {
          // Couldn't even fetch — mark errored so we don't loop on it.
          writes.push({
            method: 'setPdfMetadata',
            args: [
              {
                url,
                title: null,
                author: null,
                pageCount: null,
                creationDate: null,
                producer: null,
                status: -1,
              },
            ],
          });
          failed++;
        }
      }
    };

    const workers: Promise<void>[] = [];
    for (let i = 0; i < concurrency; i++) workers.push(worker());
    await Promise.all(workers);
    await writes.flush();
    this.emit(
      'info',
      `PDF metadata probe complete: ${withMeta}/${urls.length} with metadata, ${failed} failed`,
    );
  }

  /**
   * V2 Faz 15 — performance budget pass. Stamps each internal 200 HTML
   * page with a bitmask of which configured ceilings it exceeded
   * (response time / transfer size / LCP / CLS). Pure SQL over every HTML
   * row, so it goes through the host's DB hook (the writer worker on
   * desktop) like the other passes; when the budget is disabled the column
   * is wiped to NULL.
   */
  private async runBudgetPass(): Promise<void> {
    if (this.stopped) return;
    const budget = this.config.performanceBudget;
    if (!budget) return;
    try {
      const result = await this.dbCall<{ evaluated: number; overBudget: number }>(
        'recomputeBudgetViolations',
        [budget],
      );
      if (budget.enabled && result.evaluated > 0) {
        this.emit(
          'info',
          `Performance budget: ${result.overBudget}/${result.evaluated} page(s) over budget`,
        );
      }
    } catch (err) {
      this.emit(
        'error',
        new Error(
          `recomputeBudgetViolations failed: ${
            err instanceof Error ? err.message : String(err)
          }`,
        ),
      );
    }
  }

  private async runTlsCertProbes(): Promise<void> {
    if (!this.config.probeTlsCerts) return;
    if (this.stopped) return;
    let hosts: string[] = [];
    try {
      hosts = this.db.unprobedHttpsHosts(2_000);
    } catch (err) {
      this.emit(
        'info',
        `TLS probe skipped (DB query failed): ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return;
    }
    if (hosts.length === 0) return;
    this.emit('info', `Probing TLS certificates for ${hosts.length} host(s)…`);

    // Lazy-import the TLS module so CLI / non-HTTPS workflows don't pay
    // the load cost.
    const { probeTlsCert } = await import('./tls-probe.js');

    const concurrency = 4;
    let cursor = 0;
    let probed = 0;
    let expired = 0;
    let expiringSoon = 0;

    const writes = this.newProbeWriteBuffer();
    const progress = this.newProbeProgress('TLS probe', hosts.length);
    const worker = async (): Promise<void> => {
      while (!this.stopped) {
        const idx = cursor++;
        if (idx >= hosts.length) return;
        const host = hosts[idx];
        if (!host) return;
        await this.probeTick(progress);
        try {
          const info = await probeTlsCert(
            host,
            443,
            Math.max(2_000, this.config.requestTimeoutMs / 2),
          );
          writes.push({
            method: 'setHostCert',
            args: [
              {
                host,
                port: 443,
                validFrom: info.validFrom,
                validTo: info.validTo,
                daysUntilExpiry: info.daysUntilExpiry,
                issuer: info.issuer,
                subject: info.subject,
                signatureAlgorithm: info.signatureAlgorithm,
                protocol: info.protocol,
                legacyProtocol: info.legacyProtocol,
                chainLength: info.chainLength,
                chainSubjects: info.chainSubjects,
                probeStatus: info.error ? 0 : 200,
                probeError: info.error,
              },
            ],
          });
          if (info.daysUntilExpiry !== null) {
            if (info.daysUntilExpiry < 0) expired++;
            else if (info.daysUntilExpiry <= 30) expiringSoon++;
          }
          probed++;
        } catch (err) {
          writes.push({
            method: 'setHostCert',
            args: [
              {
                host,
                port: 443,
                validFrom: null,
                validTo: null,
                daysUntilExpiry: null,
                issuer: null,
                subject: null,
                signatureAlgorithm: null,
                protocol: null,
                legacyProtocol: 'untested',
                chainLength: null,
                chainSubjects: null,
                probeStatus: 0,
                probeError: err instanceof Error ? err.message : String(err),
              },
            ],
          });
        }
      }
    };

    const workers: Promise<void>[] = [];
    for (let i = 0; i < concurrency; i++) workers.push(worker());
    await Promise.all(workers);
    await writes.flush();
    this.emit(
      'info',
      `TLS probe complete: ${probed} hosts, ${expired} expired, ${expiringSoon} expiring ≤30d`,
    );
  }

  /**
   * List-mode entry point — fetch each URL in `urlList` exactly once, no
   * link follow, no sitemap discovery. robots.txt is not loaded up front,
   * but with Respect robots.txt on each listed origin's file is fetched on
   * first sight and every URL waits for it. The start URL field
   * is repurposed to a list-fingerprint so the resume / reset decision
   * still works (changing the list re-runs from scratch).
   *
   * The fetch / parse / persist pipeline (`fetchAndProcess`) is shared
   * with spider mode — the only difference here is what we put on the
   * queue and the disabled scope so links never get re-enqueued.
   */
  private async startListMode(): Promise<void> {
    const urls = this.dedupeNormalized(this.config.urlList);
    if (urls.length === 0) {
      this.emit('error', 'List mode: urlList is empty (or no entries normalised to valid URLs).');
      this.finishEmptyFixedCrawl();
      return;
    }
    // Every listed URL is one the user named — their normalised forms
    // (URL rewrites, forced https) carry the credentials too.
    this.trustCredentialSeeds(urls);
    // Fingerprint: list signature is "list:<count>:<first-url>". Two crawls
    // with the same first URL + same count look identical — good enough
    // heuristic; users who really want a fresh start can use Clear.
    const fingerprint = `list:${urls.length}:${urls[0] ?? ''}`;
    await this.runFixedUrlCrawl(urls, fingerprint);
  }

  /**
   * Sitemap-mode entry point — treat `startUrl` as a sitemap (or
   * sitemap-index) URL, fetch + parse it, then crawl every `<loc>` it
   * lists exactly once (no link follow — same engine as List mode). The
   * parsed entries are also persisted to `sitemap_urls` so the post-crawl
   * orphan / sitemap-issue reports have data to compare against. Fetch
   * failures surface as an 'error' event, never thrown.
   */
  private async startSitemapMode(): Promise<void> {
    const sitemapUrl = this.config.startUrl.trim();
    if (!sitemapUrl) {
      this.emit('error', 'Sitemap mode: no sitemap URL provided.');
      this.finishEmptyFixedCrawl();
      return;
    }

    this.applyProcessPriority();

    const controller = new AbortController();
    this.sitemapAbort = controller;
    // Sitemap fetch gets a longer budget than passive discovery — it is
    // the crawl's only URL source here, so a slow server shouldn't abort
    // the whole run prematurely.
    const t = setTimeout(
      () => controller.abort(),
      Math.max(30_000, this.config.requestTimeoutMs * 2),
    );
    let entries: SitemapEntry[] = [];
    try {
      const sitemapMaxUrls = Math.max(50_000, this.config.maxUrls);
      const result = await fetchSitemaps([sitemapUrl], {
        userAgent: this.config.userAgent,
        signal: controller.signal,
        timeoutMs: this.config.requestTimeoutMs,
        maxUrls: sitemapMaxUrls,
        maxDepth: 3,
        rewrites: this.urlRewrites,
      });
      entries = result.entries;
      this.emit(
        'info',
        `Sitemap mode: parsed ${result.sitemapsParsed.length}/${result.sitemapsTried.length} sitemap(s), ${entries.length} URL(s)${result.truncated ? ` (truncated at ${sitemapMaxUrls.toLocaleString()})` : ''}`,
      );
    } catch (err) {
      if (!this.stopped) {
        this.emit(
          'error',
          `Sitemap mode: could not fetch ${sitemapUrl} — ${formatFetchError(err)}`,
        );
      }
      this.finishEmptyFixedCrawl();
      return;
    } finally {
      clearTimeout(t);
      this.sitemapAbort = null;
    }

    if (this.stopped) return;

    const urls = this.dedupeNormalized(entries.map((e) => e.url));
    if (urls.length === 0) {
      this.emit('error', `Sitemap mode: ${sitemapUrl} yielded no crawlable URLs.`);
      this.finishEmptyFixedCrawl();
      return;
    }

    const fingerprint = `sitemap:${sitemapUrl}:${urls.length}`;
    // Persist entries for orphan / sitemap reports — but only *after* the
    // reset inside runFixedUrlCrawl, else the DELETE-all in setSitemapUrls
    // would be wiped by the table reset. The callback runs post-reset.
    await this.runFixedUrlCrawl(urls, fingerprint, async () => {
      if (entries.length > 0) {
        await this.dbCall<void>('setSitemapUrls', [entries]);
      }
    });
  }

  /** Normalise + dedupe a raw URL list, dropping entries that don't
   *  normalise to a valid URL. Shared by List and Sitemap modes. */
  private dedupeNormalized(raw: readonly string[]): string[] {
    const urls: string[] = [];
    const seenInList = new Set<string>();
    for (const r of raw) {
      const norm = normalizeUrl(r, undefined, this.urlRewrites);
      if (!norm) continue;
      if (seenInList.has(norm)) continue;
      seenInList.add(norm);
      urls.push(norm);
    }
    return urls;
  }

  /** Clean-completion path for an empty fixed-URL crawl (List / Sitemap
   *  with nothing to fetch): stop, clear the resume checkpoint, emit done. */
  private finishEmptyFixedCrawl(): void {
    this.running = false;
    this.emitProgressFinal();
    if (!this.stopped) {
      try {
        this.db.clearQueueCheckpoint();
      } catch {
        /* checkpoint table may not yet exist on very old DBs — ignore */
      }
      this.emit('done', this.db.getSummary());
    }
  }

  /**
   * Shared engine for the two "fetch a fixed set of URLs, don't follow
   * links" modes (List and Sitemap). Handles the reset/resume fingerprint,
   * forces exact-url scope so outlinks never re-enqueue, runs the crawl to
   * idle, then the standard post-crawl passes. `afterReset` (optional) runs
   * after the reset/setMeta but before enqueue — used by Sitemap mode to
   * (re)populate `sitemap_urls` once the table reset has settled.
   */
  private async runFixedUrlCrawl(
    urls: string[],
    fingerprint: string,
    afterReset?: () => Promise<void>,
  ): Promise<void> {
    const previousStart = this.db.getMeta('startUrl');
    // A crash-recovery resume continues the interrupted crawl, so its rows
    // must survive even though the fingerprint may no longer match — a
    // sitemap that gained or lost a single URL changes the count baked into
    // it, and wiping there would destroy exactly the data the user asked to
    // keep. The fingerprint is left pointing at the list that was actually
    // crawled, so a later Start still reads a drifted list as a new crawl.
    if (!this.resumeOnly) {
      if (previousStart !== fingerprint) {
        this.db.reset();
        this.onProjectReset?.();
      }
      this.db.setMeta('startUrl', fingerprint);
    }
    if (afterReset) await afterReset();

    // What the webhook names as the crawled address: the sitemap the user
    // entered, or a list's first URL (its start URL field is not in use).
    const reportedUrl = this.config.mode === 'sitemap' ? this.config.startUrl.trim() : urls[0]!;

    // Force exact-url scope so anything fetched in fetchAndProcess never
    // re-enqueues its outlinks, and bake the first URL into startUrl so
    // progress events have a sensible label.
    this.config = {
      ...this.config,
      scope: 'exact-url',
      startUrl: urls[0]!,
    };

    this.applyProcessPriority();
    this.startMemoryMonitor();

    this.progressTimer = setInterval(() => this.emitProgress(), 500);
    this.startIssueRecomputeTimer();
    this.startQueueCheckpointTimer();

    // Resume: mark everything already in the project as seen so the loop
    // below only picks up what is genuinely still outstanding. Without it a
    // resumed List/Sitemap run re-fetches the whole source list — the exact
    // "it didn't carry on where it left off" the checkpoint exists to
    // prevent. Spider mode gets the same treatment from `hydrateFromDb`.
    // The checkpointed pending URLs are already queued by the caller
    // (`enqueueCheckpointed`) before `start()`, so they survive this sweep;
    // list entries added since the interruption are still picked up below.
    if (this.resumeOnly) {
      for (const known of this.db.getAllUrls()) {
        this.seen.add(known);
      }
      this.crawled = this.db.countCrawledUrls();
      this.resourceAdmitted = this.db.countSubresourceUrls();
    }

    for (const u of urls) {
      this.enqueue({ url: u, depth: 0 });
    }

    try {
      await this.drainCrawlQueue();
      await this.externalQueue.onIdle();
    } finally {
      if (this.progressTimer) clearInterval(this.progressTimer);
      this.progressTimer = null;
      if (this.memoryWatchdogTimer) clearInterval(this.memoryWatchdogTimer);
      this.memoryWatchdogTimer = null;
      this.stopIssueRecomputeTimer();
      this.stopQueueCheckpointTimer();
    }

    // Identical post-crawl pipeline to spider mode — routed through the
    // writer-worker hooks (runDbPass / recomputeIssues) instead of blocking
    // SQL on the main thread, and now includes boilerplate coverage +
    // manifest probes that list mode previously skipped. See rule 1.7.
    this.finishing = true;
    this.emitProgressFinal();
    await this.runPostCrawlPasses();
    const webhook = await this.buildWebhookPayload(reportedUrl);
    this.running = false;
    this.stopMemoryMonitor();
    this.discoveredAtEnd = this.seen.size;
    this.seen.clear();
    this.externalSeen.clear();
    this.finishing = false;
    this.emitProgressFinal();
    if (!this.stopped) {
      // Wave 6 — Clean completion clears the checkpoint so the next
      // app launch doesn't offer to "resume" a crawl that already
      // finished successfully.
      try {
        this.db.clearQueueCheckpoint();
      } catch {
        /* checkpoint table may not yet exist on very old DBs — ignore */
      }
      this.emit('done', this.db.getSummary());
      if (webhook) this.fireWebhook(webhook);
    }
  }

  /**
   * Discover + ingest sitemaps off the critical path. Runs in parallel
   * with the actual crawl so the user sees rows trickle in immediately
   * instead of staring at an empty table for 3–4 s while a 20k-URL
   * sitemap is fetched. Errors are surfaced via 'error' / 'info' events,
   * never thrown — sitemap discovery is best-effort.
   *
   * Handles two sources in one pass so `sitemap_urls` is written exactly
   * once (it is a replace-all table — two concurrent writers would clobber
   * each other):
   *   1. Auto-discovered roots (robots.txt + conventional paths), when
   *      `discoverSitemaps` is on. Recorded only.
   *   2. User-supplied `seedSitemapUrls` (spider mode). Recorded AND their
   *      `<loc>` entries are enqueued as extra depth-0 crawl seeds — so a
   *      sitemap at a non-standard path still feeds discovery + reports.
   */
  private async discoverAndIngestSitemaps(origin: string): Promise<void> {
    try {
      const controller = new AbortController();
      this.sitemapAbort = controller;
      // Sitemap discovery is preliminary work — keep its budget bounded
      // so a slow sitemap server can't stall post-crawl recompute.
      const t = setTimeout(
        () => controller.abort(),
        Math.max(5000, this.config.requestTimeoutMs),
      );
      try {
        // Sitemap entry cap follows the crawl-level cap so 1M-URL crawls
        // can ingest the full sitemap, with a sensible floor for tiny caps.
        const sitemapMaxUrls = Math.max(50_000, this.config.maxUrls);
        const fetchOpts = {
          userAgent: this.config.userAgent,
          signal: controller.signal,
          timeoutMs: this.config.requestTimeoutMs,
          maxUrls: sitemapMaxUrls,
          maxDepth: 3,
          rewrites: this.urlRewrites,
        };

        // (1) Auto-discovered sitemaps — recorded only.
        let autoEntries: SitemapEntry[] = [];
        if (this.config.discoverSitemaps) {
          const roots = await discoverSitemapUrls(
            origin,
            this.config.userAgent,
            controller.signal,
          );
          // If stop() ran while we were discovering, bail without ingesting
          // — otherwise a zombie 'info' / 'sitemap_urls' write leaks into
          // whatever crawl ran next.
          if (this.stopped) return;
          const res = await fetchSitemaps(roots, fetchOpts);
          if (this.stopped) return;
          autoEntries = res.entries;
          if (res.entries.length > 0) {
            this.emit(
              'info',
              `Sitemap: parsed ${res.sitemapsParsed.length}/${res.sitemapsTried.length}, ${res.entries.length} URLs${res.truncated ? ` (truncated at ${sitemapMaxUrls.toLocaleString()})` : ''}`,
            );
          }
          // Spider → Crawl "Crawl Linked XML Sitemaps". Auto-discovery on
          // its own only records entries, which is what the sitemap issue
          // filters compare against. Crawling them as well is what finds
          // orphans — pages the sitemap declares but nothing links to.
          if (this.config.crawlLinkedSitemaps) {
            for (const e of res.entries) {
              const norm = normalizeUrl(e.url, undefined, this.urlRewrites);
              if (norm) this.deferredSitemapSeeds.push(norm);
            }
          }
        }

        // (2) User-supplied seed sitemaps — recorded AND enqueued.
        let seedEntries: SitemapEntry[] = [];
        // Relative entries (`/sitemap.xml`) resolve against the start
        // URL's origin, like a browser resolves a link on the home page.
        const seedRoots = resolveSitemapUrls(this.config.seedSitemapUrls, `${origin}/`);
        if (seedRoots.length > 0) {
          const res = await fetchSitemaps(seedRoots, fetchOpts);
          if (this.stopped) return;
          seedEntries = res.entries;
          let seeded = 0;
          for (const e of res.entries) {
            const norm = normalizeUrl(e.url, undefined, this.urlRewrites);
            if (!norm) continue;
            this.enqueue({ url: norm, depth: 0 });
            seeded++;
          }
          this.emit(
            'info',
            `Sitemap seed: ${seeded} URL(s) from ${res.sitemapsParsed.length}/${res.sitemapsTried.length} sitemap(s) queued as crawl seeds`,
          );
        }

        // Single merged write — seed entries first so their source wins on
        // `<loc>` conflicts (ON CONFLICT DO NOTHING keeps the first).
        if (this.stopped) return;
        const merged = [...seedEntries, ...autoEntries];
        if (merged.length > 0) {
          await this.dbCall<void>('setSitemapUrls', [merged]);
        }
      } finally {
        clearTimeout(t);
        this.sitemapAbort = null;
      }
    } catch (err) {
      // Aborts during stop() are expected and not user-visible noise.
      if (this.stopped) return;
      this.emit('error', `Sitemap discovery skipped: ${formatFetchError(err)}`);
    }
  }

  /** Known URLs a refresh run still has to re-fetch, and how far into it
   *  we are. Fed to the queue in slices rather than all at once — see
   *  `feedRefreshBacklog`. */
  private refreshBacklog: { url: string; depth: number }[] = [];
  private refreshBacklogIndex = 0;

  /** How many backlog URLs to queue per top-up. */
  private static readonly REFRESH_FEED_CHUNK = 5000;

  /**
   * Queue the next slice of a refresh run's backlog.
   *
   * Dumping a whole site onto the queue in one go would materialise a
   * queue task per URL up front (a real memory spike past ~100 K pages)
   * and, worse, silently lose the tail on any project with a
   * `maxQueueSize`: `enqueue` drops anything arriving above the cap, so
   * those pages would never be re-crawled and the run would report
   * success having skipped them. Feeding in slices and topping up as the
   * queue drains keeps coverage complete at any site size.
   */
  private feedRefreshBacklog(): void {
    if (this.stopped) return;
    if (this.refreshBacklogIndex >= this.refreshBacklog.length) return;
    const cap = this.config.maxQueueSize;
    const room =
      cap > 0
        ? Math.max(0, cap - (this.queue.size + this.queue.pending))
        : Crawler.REFRESH_FEED_CHUNK;
    const take = Math.min(Crawler.REFRESH_FEED_CHUNK, room);
    if (take <= 0) return;
    const end = Math.min(
      this.refreshBacklog.length,
      this.refreshBacklogIndex + take,
    );
    for (; this.refreshBacklogIndex < end; this.refreshBacklogIndex++) {
      const row = this.refreshBacklog[this.refreshBacklogIndex]!;
      // Already known, so `seen` holds it from the hydrate sweep above —
      // drop it so enqueue accepts the re-fetch. Anything the live
      // link-follow path reaches first stays deduped: enqueue re-adds it
      // to `seen`, and the backlog's own enqueue then no-ops.
      this.seen.delete(row.url);
      this.enqueue({ url: row.url, depth: row.depth });
    }
  }

  private async hydrateFromDb(
    opts: { refresh: boolean } = { refresh: false },
  ): Promise<void> {
    // Mark every already-known URL as "seen" so enqueue can skip them.
    for (const url of this.db.getAllUrls()) {
      this.seen.add(url);
    }
    // A refresh counts its own work from zero — the progress bar should
    // read "0 of 122 re-crawled", not start at 122 and never move.
    this.crawled = opts.refresh ? 0 : this.db.countCrawledUrls();
    // Same reasoning for the subresource quota: a resumed crawl continues
    // spending the original allowance. A refresh re-crawls the known set, so
    // it starts over alongside `crawled`.
    this.resourceAdmitted = opts.refresh ? 0 : this.db.countSubresourceUrls();

    // Targeted Re-Spider: fetch only the listed URLs. They are dropped
    // from `seen` so enqueue accepts them despite already having rows;
    // everything else stays seen, so the run costs one request per seed
    // plus whatever genuinely new links those pages turn up.
    if (this.respiderSeeds !== null) {
      for (const url of this.respiderSeeds) {
        this.seen.delete(url);
        this.enqueue({ url, depth: this.db.getUrlDepth(url) ?? 0 });
      }
      return;
    }

    // Refresh run — Start pressed again on a site that is already in the
    // project. Re-fetch every page we hold, so a site the user has since
    // edited shows its current state and the reports are rebuilt from
    // fresh responses. Links discovered along the way that the project
    // has never seen are followed as usual, which is how pages added
    // since the last crawl get picked up.
    if (opts.refresh) {
      this.refreshBacklog = this.db.getCrawledInternalUrls();
      this.refreshBacklogIndex = 0;
      if (this.refreshBacklog.length > 0) {
        this.emit(
          'info',
          `Refresh: re-crawling ${this.refreshBacklog.length} known URL(s)…`,
        );
      }
      this.feedRefreshBacklog();
    }

    // If the start URL isn't in the DB yet, kick off a brand-new crawl from it.
    let seededStartUrl: string | null = null;
    if (!this.db.hasUrl(this.config.startUrl)) {
      // Stub upsert before enqueue so the seed surfaces in the URL
      // table within ~100 ms of clicking Start instead of waiting for
      // the full network round-trip + parse + write (~2 s on a typical
      // site). status_code=null reads as "fetching" in the table.
      // fetchAndProcess's writeFetchedUrl later overwrites every field
      // with the real response data via INSERT … ON CONFLICT UPDATE.
      try {
        this.db.upsertUrl({
          url: this.config.startUrl,
          urlMalformed: isUrlMalformed(this.config.startUrl) ? 1 : 0,
          urlTrap: this.trapKind(this.config.startUrl),
          contentKind: 'html',
          statusCode: null,
          statusText: 'fetching',
          indexability: 'indexable',
          depth: 0,
        });
      } catch {
        /* non-fatal: fetchAndProcess will still write the real row */
      }
      this.enqueue({ url: this.config.startUrl, depth: 0 });
      seededStartUrl = this.config.startUrl;
    }

    // Re-queue any internal link targets that were discovered before the
    // previous Stop but never actually fetched. Honour `followNofollow`
    // — without this filter, hitting Start a second time would crawl
    // every nofollow link target that the previous crawl had correctly
    // skipped, and the user would see "extra" URLs appear that the live
    // link-follow path would never have touched.
    const excludeNofollow = !this.config.followNofollow;
    // Same drain query as the post-crawl pass — off the main thread for
    // the same reason (see runSpider's drain loop).
    const pendingLinks = await this.dbCall<{ url: string; depth: number }[]>(
      'getPendingInternalLinks',
      [{ excludeNofollow }],
    );
    for (const pending of pendingLinks) {
      // The start-URL stub written above has no status code yet, so the
      // query's re-crawl half returns it as unfinished work. Re-queueing
      // it fetched the start page twice on every new crawl and counted it
      // twice in "Crawled" (3 crawled for a 2-page site).
      if (pending.url === seededStartUrl) continue;
      // Drop from `seen` so enqueue accepts it — these URLs are genuinely
      // unfinished work.
      this.enqueuePending(pending);
    }

    // Re-queue any external URLs that were stubbed but never probed.
    for (const extUrl of this.db.getUnprobedExternalUrls()) {
      this.enqueueExternal(extUrl);
    }
  }

  /**
   * Re-queue a URL the project lists as unfinished internal work. A crawl
   * from before external pages stopped recording their links left rows
   * that point at the external site's own pages as "internal"; those are
   * checked once when external links are checked, and skipped otherwise.
   */
  private enqueuePending(p: { url: string; depth: number }): void {
    const foreign = this.isForeignHost(p.url);
    if (foreign && !this.config.crawlExternal) return;
    this.seen.delete(p.url);
    this.enqueue({ url: p.url, depth: p.depth, checkOnly: foreign });
  }

  private enqueueExternal(url: string): void {
    if (this.stopped) return;
    if (this.externalSeen.has(url)) return;
    // Bound external discovery the same way internal crawling is bounded.
    // Without these caps `externalSeen` and the probe queue grow without
    // limit on sites with a huge external-link graph (directories,
    // aggregators) — the internal `enqueue` has the same guards.
    if (this.externalSeen.size >= this.config.maxUrls) return;
    if (
      this.config.maxQueueSize > 0 &&
      this.externalQueue.size + this.externalQueue.pending >=
        this.config.maxQueueSize
    ) {
      return;
    }
    if (!this.passesUrlFilter(url)) return;
    this.externalSeen.add(url);
    this.externalQueue
      .add(() => this.probeExternal(url))
      .catch((err: unknown) => {
        this.emit(
          'error',
          `External probe error: ${err instanceof Error ? err.message : String(err)}`,
        );
      });
  }

  private async probeExternal(url: string): Promise<void> {
    if (this.stopped) return;

    // SSRF guard: never fetch an internal/loopback/link-local address on
    // behalf of a crawled page (e.g. `http://169.254.169.254/…` cloud
    // metadata, `http://192.168.x/admin`). Skip unless the START host is
    // itself private — an intranet crawl legitimately targets private space.
    if (isPrivateHost(url) && !isPrivateHost(this.config.startUrl)) {
      await this.dbCall<void>('updateExternalProbe', [
        url,
        {
          statusCode: null,
          statusText: 'Skipped: private/internal address (SSRF guard)',
          responseTimeMs: 0,
          skipped: 'Private or internal address, not requested',
        },
      ]);
      return;
    }

    // Only attach the crawl's Authorization / custom headers inside the
    // credential boundary. Sending the start site's Basic auth or a bypass
    // header (`X-Vercel-Protection-Bypass`, …) to an arbitrary third-party
    // host is a credential leak — the fetch spec only strips auth on
    // cross-origin REDIRECTS, not on a direct fetch.
    const trusted = this.credentialsAllowed(url);
    const probeAuth = trusted ? this.config.auth : undefined;
    const probeHeaders = trusted ? this.config.customHeaders : {};

    const t0 = Date.now();
    const cfgUa = this.resolveUserAgent(url);

    // One fetch attempt with its OWN timeout budget. Giving HEAD and the GET
    // retry independent AbortControllers is what stops a hung HEAD from eating
    // the GET's time and collapsing a specific error (connect timeout, TLS
    // reject) into a generic "operation was aborted — raise your Timeout".
    const attempt = async (
      method: 'HEAD' | 'GET',
      ua: string,
      dispatcher?: Dispatcher,
    ): Promise<{ res?: Awaited<ReturnType<typeof undiciFetch>>; err?: unknown }> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.config.requestTimeoutMs);
      try {
        const res = await undiciFetch(url, {
          method,
          headers: defaultRequestHeaders(
            ua,
            this.config.acceptLanguage,
            probeHeaders,
            probeAuth,
          ),
          // Always manual for external outlinks: an external link IS its
          // own response, so we report the link's immediate status. Under
          // 'follow' the recorded status was the FINAL hop's — so a working
          // `/old` (301 → 404 `/new`) was reported as 404 against `/old`,
          // and the user "fixed" the wrong link. Manual makes external
          // links consistent with how internal redirects are recorded
          // (30x + redirect target).
          redirect: 'manual',
          signal: controller.signal,
          ...(dispatcher ? { dispatcher } : {}),
        });
        return { res };
      } catch (err) {
        return { err };
      } finally {
        clearTimeout(timer);
      }
    };

    // 1) Cheap HEAD with the configured UA.
    let { res, err } = await attempt('HEAD', cfgUa);

    // 2) Confirm any HEAD error with a GET before calling the link broken.
    //    Servers that only route GET answer HEAD with 404 (bsky.app profile
    //    links: HEAD 404, GET 200 — found live as 191 "broken" pages), and
    //    bot walls treat the two differently. The configured UA goes first:
    //    a site that serves an honest crawler can still challenge the dated
    //    browser UA below (seen live on a Cloudflare news site). The browser
    //    UA is the second try, for walls that block bot UAs outright. The
    //    best answer wins — a working page, else a bot-protection answer
    //    (unknown, not broken), else the error itself.
    const headBlocked = !!res && res.status >= 400;
    const headRecoverableThrow = !res && !isHardTransportError(err);
    if (headBlocked || headRecoverableThrow) {
      try {
        await res?.body?.cancel();
      } catch {
        /* ignore */
      }
      const rank = (r: Awaited<ReturnType<typeof undiciFetch>>): number =>
        detectBotProtection(r.status, r.headers) ? 1 : r.status < 400 ? 0 : 2;
      let got = await attempt('GET', cfgUa);
      if (
        got.res &&
        got.res.status >= 400 &&
        (got.res.status >= 500 || HEAD_UNRELIABLE_STATUSES.has(got.res.status)) &&
        cfgUa !== BROWSER_FALLBACK_UA
      ) {
        const alt = await attempt('GET', BROWSER_FALLBACK_UA);
        if (alt.res && rank(alt.res) < rank(got.res)) {
          try {
            await got.res.body?.cancel();
          } catch {
            /* ignore */
          }
          got = alt;
        } else {
          try {
            await alt.res?.body?.cancel();
          } catch {
            /* ignore */
          }
        }
      } else if (!got.res && !isHardTransportError(got.err)) {
        got = await attempt('GET', BROWSER_FALLBACK_UA);
      }
      if (got.res) {
        res = got.res;
        err = undefined;
      } else if (!res) {
        // Prefer the more specific of the two transport errors.
        err = got.err ?? err;
      }
    }

    // 3) Last-resort TLS-relaxed retry for incomplete-chain certificates that
    //    browsers accept (via AIA) but Node rejects. External link checking
    //    only needs the status code. Skipped when a proxy is active.
    if (!res && isCertVerifyError(err)) {
      const lenient = buildLenientDispatcher();
      if (lenient) {
        const got = await attempt('GET', BROWSER_FALLBACK_UA, lenient);
        if (got.res) {
          res = got.res;
          err = undefined;
        }
      }
    }

    const responseTimeMs = Date.now() - t0;
    if (res) {
      // Judged before the body is dropped: an error the headers don't settle
      // needs its body to tell a vendor's block page from a broken link.
      const botBlock = (await detectBlockedResponse(res))?.label ?? null;
      try {
        await res.body?.cancel();
      } catch {
        /* ignore */
      }
      // On a 3xx, resolve the Location so the row shows "→ target" the way
      // internal redirects do, instead of a bare status.
      let redirectTarget: string | null = null;
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (loc) redirectTarget = normalizeUrl(loc, url) ?? loc;
      }
      await this.dbCall<void>('updateExternalProbe', [
        url,
        {
          statusCode: res.status,
          statusText: botBlock ?? (res.statusText || null),
          botBlocked: botBlock,
          contentType: res.headers.get('content-type'),
          contentKind: errorAnswerKind(url, res.status),
          contentLength: parseIntSafe(res.headers.get('content-length')),
          responseTimeMs,
          redirectTarget,
        },
      ]);
    } else {
      await this.dbCall<void>('updateExternalProbe', [
        url,
        {
          statusCode: null,
          statusText: formatFetchError(err),
          responseTimeMs,
        },
      ]);
    }
  }

  stop(): void {
    // Emit 'stopped' only on the first transition — clearCrawlDb and
    // the Stop IPC handler can both call stop() on the same instance.
    const wasStopped = this.stopped;
    const wasRunning = this.running;
    this.stopped = true;
    this.running = false;
    this.paused = false;
    this.setOp('idle');
    this.stopMemoryMonitor();
    // The frame that turns the toolbar's Stop into "Finishing…". Without
    // it the UI heard nothing until the post-crawl passes had run — Stop
    // looked dead for as long as they took. `wasRunning` keeps a stop()
    // that lands after a natural finish (Clear, teardown) from raising a
    // flag nobody would lower.
    if (!wasStopped && wasRunning) {
      this.finishing = true;
      this.emitProgressFinal();
    }
    // Stop the periodic checkpoint timer immediately. Without this,
    // the 30-second setInterval keeps firing until start()'s `finally`
    // block tears it down — which on a stop-during-post-crawl can run
    // after `db.reset()` (Clear button), repopulating crawl_queue from
    // a stale `pendingItems` snapshot and resurrecting the recovery
    // prompt on the next launch.
    this.stopQueueCheckpointTimer();
    this.stopIssueRecomputeTimer();
    this.robotsAbort.abort();
    // Cancel any in-flight sitemap discovery so its 'info' / 'done'
    // events don't leak into the next crawl.
    if (this.sitemapAbort) {
      try {
        this.sitemapAbort.abort();
      } catch {
        /* ignore */
      }
      this.sitemapAbort = null;
    }
    // Abort every in-flight HTTP fetch. Without this, Stop only halts
    // *new* dispatch — the ~20 fetches already in flight would each
    // finish their request and write a row, which races with Clear's
    // db.reset() and resurrects ~19 rows in the table. The catch
    // branch in fetchAndProcess detects the stopped-abort and exits
    // silently without writing.
    for (const c of this.inFlightFetchControllers) {
      try {
        c.abort();
      } catch {
        /* ignore — already aborted */
      }
    }
    // Drop any queued work. If paused, unblock onIdle() so start() can resolve.
    this.queue.clear();
    this.externalQueue.clear();
    this.queue.start();
    this.externalQueue.start();
    if (!wasStopped) this.emit('stopped');
  }

  pause(): void {
    if (this.stopped || this.paused) return;
    this.paused = true;
    this.pausedReason ??= 'user';
    // PQueue.pause() halts new dispatch. By itself that lets every
    // in-flight fetch run to completion — at concurrency 20 the user
    // sees ~20 more URLs land in the table before things stop, which
    // reads as "Pause didn't work." Aborting the live controllers
    // turns Pause into "stop now": fetchAndProcess detects a paused-
    // abort, re-enqueues the URL, and returns without writing a row.
    this.queue.pause();
    this.externalQueue.pause();
    for (const c of this.inFlightFetchControllers) {
      try {
        c.abort();
      } catch {
        /* ignore — already aborted */
      }
    }
    this.setOp('paused');
    // User-initiated state change — never throttle it, the button must
    // flip on the next frame rather than up to 200 ms later.
    this.emitProgressFinal();
  }

  /**
   * Turn Adaptive speed on or off for this running crawl — the user
   * enabled it after the crawl started drawing 429s. Off restores the
   * full configured rate at once.
   */
  setAdaptiveSpeed(enabled: boolean): void {
    if (this.config.adaptiveSpeed === enabled) return;
    this.config = { ...this.config, adaptiveSpeed: enabled };
    if (!enabled) {
      this.adaptiveRateScale = 1;
      this.adaptiveCooldownUntil = 0;
      this.adaptiveCleanStreak = 0;
      this.setThrottleScale(1, 'adaptive');
    }
    this.emit('info', `Adaptive speed ${enabled ? 'enabled' : 'disabled'} for the running crawl.`);
    this.emitProgressFinal();
  }

  resume(): void {
    if (this.stopped || !this.paused) return;
    this.paused = false;
    // Resuming after an automatic pause gives the host a clean slate.
    if (this.pausedReason === 'host-unresponsive') this.noResponseStreak.clear();
    this.pausedReason = null;
    this.queue.start();
    this.externalQueue.start();
    this.setOp('idle');
    this.emitProgressFinal();
  }

  get isRunning(): boolean {
    return !this.stopped;
  }

  get isPaused(): boolean {
    return this.paused;
  }

  private dnsAnnouncedTier2 = false;
  private dnsAnnouncedTier3 = false;

  /**
   * Wire DNS-tier escalation events from the global resilient resolver
   * into this Crawler's event stream. Surfaces in the in-app Logs window
   * as a one-time `warn` per tier per crawl ("DNS bypass active …"), then
   * subsequent per-host lookups stay at debug level so the log panel
   * isn't flooded.
   *
   * The hook is auto-cleared when this crawl emits `done` so a future
   * Crawler instance — or a stop()-then-restart cycle — installs a fresh
   * announcement state and we don't leak `this` into module-level state.
   */
  private installDnsHook(): void {
    this.dnsAnnouncedTier2 = false;
    this.dnsAnnouncedTier3 = false;
    setActiveDnsHook((event) => {
      if (event.outcome === 'success' && event.tier === 'public-udp') {
        if (!this.dnsAnnouncedTier2) {
          this.dnsAnnouncedTier2 = true;
          this.emit(
            'warn',
            `DNS bypass active: system resolver unavailable, falling back to public DNS (${event.via}) for ${event.hostname}. Crawl continues automatically — no user action required.`,
          );
        } else {
          this.emit(
            'debug',
            `DNS via public UDP: ${event.hostname} (${event.via}) in ${event.durationMs}ms`,
          );
        }
      } else if (event.outcome === 'success' && event.tier === 'doh') {
        if (!this.dnsAnnouncedTier3) {
          this.dnsAnnouncedTier3 = true;
          this.emit(
            'warn',
            `DNS bypass active (DoH): port-53 unreachable on this network, resolving via DNS-over-HTTPS to ${event.via} for ${event.hostname}. Crawl continues automatically — no user action required.`,
          );
        } else {
          this.emit(
            'debug',
            `DNS via DoH: ${event.hostname} (${event.via}) in ${event.durationMs}ms`,
          );
        }
      } else if (event.outcome === 'failure') {
        // Tier failures during a successful cascade are normal (Tier 1
        // failed → Tier 2 succeeded). Keep them at debug so the panel
        // doesn't fill with "queryA ECONNREFUSED" entries that the user
        // can't act on.
        this.emit(
          'debug',
          `DNS tier '${event.tier}' failed for ${event.hostname}: ${event.error ?? 'unknown'}`,
        );
      }
    });
    this.once('done', () => setActiveDnsHook(null));
  }

  /**
   * One-shot environment diagnostics emitted as soon as a crawl starts.
   * Surfaces the proxy / TLS / runtime context to the log panel so a user
   * (or support) can tell at a glance whether a packaged-app crawl is
   * being intercepted by a corporate proxy or antivirus HTTPS inspection.
   * Each line is its own log entry so filtering by source = "crawler"
   * picks them up alongside the rest of the crawl noise.
   */
  private emitEnvDiagnostics(): void {
    const diag = collectNetworkDiagnostics({ proxyOverride: this.config.proxyUrl });
    this.emit(
      'info',
      `Runtime: Node ${process.version} on ${process.platform}/${process.arch}` +
        (diag.electronVersion ? ` (Electron ${diag.electronVersion})` : '') +
        (diag.undiciVersion ? `, undici ${diag.undiciVersion}` : ''),
    );
    if (diag.proxyUrl) {
      this.emit(
        'warn',
        `HTTP proxy active (${diag.proxySource}): ${diag.proxyUrl}` +
          (diag.noProxy ? ` — bypass list: ${diag.noProxy}` : ''),
      );
    } else {
      this.emit('info', 'No HTTP proxy configured (direct connections to origins).');
    }
    if (diag.caBundleSet) {
      this.emit(
        'info',
        'NODE_EXTRA_CA_CERTS is set — using a custom CA bundle (corporate root or self-signed).',
      );
    }
    if (!diag.tlsRejectUnauthorized) {
      this.emit(
        'warn',
        'NODE_TLS_REJECT_UNAUTHORIZED=0 — TLS certificate validation is DISABLED. Crawls will trust any cert; only set this for testing.',
      );
    }
    this.emit(
      'debug',
      `Crawl config: timeoutMs=${this.config.requestTimeoutMs}, retries=${this.config.retryAttempts}, ua="${this.config.userAgent}", followRedirects=${this.config.followRedirects}, respectRobots=${this.config.respectRobotsTxt}, sitemaps=${this.config.discoverSitemaps}`,
    );
  }

  /**
   * Apply the configured OS scheduling priority to the current process.
   * `os.setPriority` throws on unsupported platforms / EPERM, so failure
   * is logged-as-info, not fatal.
   */
  private applyProcessPriority(): void {
    const map: Record<CrawlConfig['processPriority'], number> = {
      normal: os.constants.priority.PRIORITY_NORMAL,
      'below-normal': os.constants.priority.PRIORITY_BELOW_NORMAL,
      idle: os.constants.priority.PRIORITY_LOW,
    };
    const target = map[this.config.processPriority];
    if (target === undefined) return;
    try {
      os.setPriority(0, target);
      if (this.config.processPriority !== 'normal') {
        this.emit('info', `Process priority set to ${this.config.processPriority}`);
      }
    } catch (err) {
      this.emit(
        'info',
        `Could not set process priority: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  /**
   * Soft memory cap. Polls RSS every 3s; when over `memoryLimitMb`, pauses
   * the queues (auto-paused flag distinguishes this from user-initiated
   * pause). When RSS drops below 80% of the cap, auto-resumes — but only
   * if the user hasn't separately paused. 0 disables the monitor.
   */
  private startMemoryMonitor(): void {
    const limitMb = this.config.memoryLimitMb;
    if (!limitMb || limitMb <= 0) return;
    const limitBytes = limitMb * 1024 * 1024;
    const resumeAtBytes = limitBytes * 0.8;
    this.memoryMonitorTimer = setInterval(() => {
      if (this.stopped) return;
      const rss = process.memoryUsage().rss;
      if (!this.memoryAutoPaused && !this.paused && rss > limitBytes) {
        this.memoryAutoPaused = true;
        this.queue.pause();
        this.externalQueue.pause();
        this.emit(
          'info',
          `Memory soft limit hit (${Math.round(rss / 1024 / 1024)} MB > ${limitMb} MB) — auto-pausing queue`,
        );
      } else if (this.memoryAutoPaused && rss < resumeAtBytes) {
        this.memoryAutoPaused = false;
        if (!this.paused) {
          this.queue.start();
          this.externalQueue.start();
          this.emit(
            'info',
            `Memory back under threshold (${Math.round(rss / 1024 / 1024)} MB) — resuming queue`,
          );
        }
      }
    }, 3000);
    // Don't keep the event loop alive for the timer alone.
    this.memoryMonitorTimer.unref?.();
  }

  private stopMemoryMonitor(): void {
    if (this.memoryMonitorTimer) {
      clearInterval(this.memoryMonitorTimer);
      this.memoryMonitorTimer = null;
    }
    this.memoryAutoPaused = false;
  }

  /** Re-queue a specific URL (e.g. user-triggered Re-Spider). */
  requeueUrl(url: string, depth = 0): void {
    if (this.stopped) return;
    this.seen.delete(url);
    this.enqueue({ url, depth });
  }

  /**
   * Manual URL injection for the running crawl — used by the TopBar
   * "Add URL…" affordance so the user can prod the queue with a URL
   * the spider didn't discover on its own. Bypasses the seen-set check
   * if the URL was already crawled (so re-crawl is possible) but still
   * respects robots/include-exclude/maxQueueSize.
   *
   * Returns whether the URL was actually accepted into the queue.
   */
  /** Wave 6 — Re-enqueue a checkpointed URL at its original depth.
   * Called by the crash-recovery flow after restoring the saved
   * pending list from `crawl_queue`. Bypasses the seen-set so the
   * URL is fetched again even though a partial crawl may already
   * have a row for it (the upsert handles dedup at the DB level).
   */
  enqueueCheckpointed(items: ReadonlyArray<{ url: string; depth: number }>): void {
    for (const item of items) {
      this.seen.delete(item.url);
      this.enqueue({ url: item.url, depth: item.depth });
    }
  }

  enqueueManual(rawUrl: string): boolean {
    if (this.stopped || !this.running) return false;
    let url: string;
    try {
      url = new URL(rawUrl).toString();
    } catch {
      return false;
    }
    // For manual injection we want re-crawl semantics, so clear the
    // seen flag if present. The DB upsert handles duplicate urls
    // idempotently.
    this.seen.delete(url);
    const before = this.seen.size;
    this.enqueue({ url, depth: 0 });
    return this.seen.size > before;
  }

  /**
   * Dispatch priority. Documents outrank subresources; p-queue runs the
   * highest number first and keeps FIFO order within a tier, so pages
   * still traverse breadth-first and resources still fetch in discovery
   * order — only the interleaving changes.
   *
   * `resourceRow` is exactly the right discriminator: `enqueueResources`
   * sets it for images / CSS / JS / media and nothing else does. Links,
   * sitemap entries, redirect hops, manual additions, and iframes (which
   * are documents that get parsed for their own links) all land in the
   * document tier.
   *
   * Why this matters: resources are enqueued before the link-follow loop
   * in `fetchAndProcess`, so under a flat FIFO queue a page's entire
   * asset set lands ahead of every link it found. On an image-heavy home
   * page that is ~90 fetches of images before the first category page —
   * the crawl looks stalled to anyone watching the (HTML-filtered) URL
   * table, and a `maxUrls` budget gets spent on assets instead of pages.
   * Nothing is skipped either way; assets are fetched as slots free up.
   */
  private static priorityFor(item: QueueItem): number {
    return item.resourceRow ? 0 : 1;
  }

  /**
   * Share of `maxUrls` that subresources may claim. `priorityFor` decides the
   * order pages and assets are *fetched* in; this decides how much of a
   * limited budget they are *allowed* in the queue for at all — the admission
   * cap in `enqueue` is first-come-first-served, and resources are enqueued
   * before the link-follow loop runs, so without a rail one image-heavy page
   * can spend the whole allowance before a single link is considered. On a
   * 90-URL budget that produced 83 images and exactly one page.
   *
   * A rail, not a redesign: it only binds on small budgets. Measured on a
   * 500-URL budget the mix moves 323→343 pages and 172→152 images, while a
   * 90-URL budget goes from 1 page to 55. Deliberately not a setting — the
   * failure it prevents is one users hit without knowing to look for it, and
   * an unlimited `maxUrls` (the default) never reaches the cap at all.
   */
  private static readonly SUBRESOURCE_BUDGET_SHARE = 0.4;

  /**
   * Subresources admitted against `maxUrls`. Seeded from the project on
   * resume so a continued crawl shares one allowance with the run that
   * created it rather than starting a fresh one.
   */
  private resourceAdmitted = 0;

  /** Callbacks waiting on an in-flight robots.txt load (see `loadRobotsFor`). */
  private robotsLoadedHooks = new Map<string, ((r: RobotsChecker) => void)[]>();

  /**
   * Fetch (once) the robots.txt of `origin`, cache its checker, then send
   * every URL parked in `robotsDeferred` for that origin back through
   * `enqueue`. `onLoaded` runs before that flush, so state it sets (the
   * start origin's Crawl-delay) is in place before the first fetch. A file
   * that cannot be read after the retries in `loadRobots` allows everything,
   * and the crawl log says so.
   */
  private loadRobotsFor(
    origin: string,
    onLoaded?: (r: RobotsChecker) => void,
  ): Promise<RobotsChecker> {
    const cached = this.robotsByOrigin.get(origin);
    if (cached) {
      onLoaded?.(cached);
      return Promise.resolve(cached);
    }
    if (onLoaded) {
      const hooks = this.robotsLoadedHooks.get(origin) ?? [];
      hooks.push(onLoaded);
      this.robotsLoadedHooks.set(origin, hooks);
    }
    const inFlight = this.robotsLoads.get(origin);
    if (inFlight) return inFlight;
    // The user's request timeout, kept between 5 s (a slow but healthy
    // origin) and 15 s (URLs of this origin wait for the verdict).
    const timeoutMs = Math.min(15_000, Math.max(5_000, this.config.requestTimeoutMs));
    const load = loadRobots(
      origin,
      this.config.userAgent,
      (msg) => {
        if (!this.stopped) this.emit('warn', msg);
      },
      { timeoutMs, signal: this.robotsAbort.signal },
    )
      .catch((): RobotsChecker => ({ isAllowed: () => true, getCrawlDelay: () => undefined }))
      .then((r) => {
        this.robotsByOrigin.set(origin, r);
        this.robotsLoads.delete(origin);
        const hooks = this.robotsLoadedHooks.get(origin) ?? [];
        this.robotsLoadedHooks.delete(origin);
        for (const hook of hooks) hook(r);
        const waiting = this.robotsDeferred.get(origin);
        this.robotsDeferred.delete(origin);
        if (waiting && !this.stopped) {
          for (const item of waiting.values()) this.enqueue(item);
        }
        return r;
      });
    this.robotsLoads.set(origin, load);
    return load;
  }

  /**
   * Park `item` until its origin's robots.txt has loaded. Returns false
   * (nothing parked) when the checker is already cached or the URL has no
   * origin to ask. Caller guards on `respectRobotsTxt`.
   */
  private deferUntilRobots(item: QueueItem): boolean {
    let origin: string;
    try {
      origin = new URL(item.url).origin;
    } catch {
      return false;
    }
    if (this.robotsByOrigin.has(origin)) return false;
    let waiting = this.robotsDeferred.get(origin);
    if (!waiting) {
      waiting = new Map();
      this.robotsDeferred.set(origin, waiting);
    }
    const prev = waiting.get(item.url);
    if (!prev || item.depth < prev.depth) waiting.set(item.url, item);
    void this.loadRobotsFor(origin);
    return true;
  }

  /**
   * Is `url` allowed by the robots.txt of ITS OWN origin? Caller guards on
   * `respectRobotsTxt`. One checker per origin — robots-parser answers
   * `undefined` for a URL from another origin than the file it parsed, so
   * a single start-origin checker let every subdomain / other-protocol URL
   * through. `enqueue` parks URLs until their checker exists, so a missing
   * one here means the URL has no usable origin.
   */
  private robotsAllows(url: string): boolean {
    try {
      return this.robotsByOrigin.get(new URL(url).origin)?.isAllowed(url) ?? true;
    } catch {
      return true;
    }
  }

  /** `robotsAllows`, waiting for the origin's robots.txt when it is not loaded yet. */
  private async robotsAllowsSettled(url: string): Promise<boolean> {
    let origin: string;
    try {
      origin = new URL(url).origin;
    } catch {
      return true;
    }
    return (await this.loadRobotsFor(origin)).isAllowed(url);
  }

  /**
   * Wait until the crawl queue is truly empty. p-queue's onIdle resolves
   * the moment size+pending hits 0, but fetchAndProcess can race with
   * that: a worker finishes the *last* in-flight task, link extraction
   * enqueues new URLs a microtask later, and onIdle has already resolved.
   * Loop while counters disagree — one extra 50 ms wait per pass guards
   * the race window without spinning. URLs parked behind a robots.txt that
   * is still loading are outstanding work too: the queue can sit idle while
   * they wait, so the loop also waits for those loads, whose flush refills
   * the queue.
   */
  private async drainCrawlQueue(): Promise<void> {
    while (!this.stopped) {
      await this.queue.onIdle();
      await new Promise<void>((r) => setTimeout(r, 50));
      // Top up a refresh run's backlog as the queue frees up. No-op for
      // a normal crawl.
      this.feedRefreshBacklog();
      if (this.queue.size + this.queue.pending > 0) continue;
      if (this.robotsDeferred.size === 0) break;
      if (this.robotsLoads.size > 0) {
        await Promise.all(this.robotsLoads.values());
        continue;
      }
      // Parked URLs with no load left to release them — cannot happen by
      // construction, but re-enqueueing either admits them (checker cached)
      // or starts the load that will, so the loop never spins on them.
      const stranded = [...this.robotsDeferred.values()];
      this.robotsDeferred.clear();
      for (const waiting of stranded) for (const item of waiting.values()) this.enqueue(item);
    }
  }

  private enqueue(item: QueueItem): void {
    if (this.stopped) return;
    if (this.seen.has(item.url)) return;
    if (this.seen.size >= this.config.maxUrls) return;
    // Subresource share of the budget (see SUBRESOURCE_BUDGET_SHARE). Checked
    // after the overall cap so the budget total is unchanged — this only
    // decides who gets to claim the remaining slots.
    if (
      item.resourceRow &&
      this.resourceAdmitted >=
        Math.round(this.config.maxUrls * Crawler.SUBRESOURCE_BUDGET_SHARE)
    ) {
      return;
    }
    if (item.depth > this.config.maxDepth) return;
    // No verdict yet for this origin: park the URL until its robots.txt
    // has loaded (it comes back through here then). Ahead of the trap
    // guards so their counters see each URL once.
    if (this.config.respectRobotsTxt && this.deferUntilRobots(item)) return;
    // Link-loop guard, before robots/filters so a runaway `/a/a/a/...` fan-out
    // costs one cheap string check rather than a robots lookup per hop.
    // What the user asked for explicitly is exempt.
    if (this.isLoopTrap(item.url) && !this.isRequested(item.url)) {
      this.loopTrapsDropped++;
      return;
    }
    if (this.isCalendarTrapped(item.url) && !this.isRequested(item.url)) {
      this.calendarTrapDropped++;
      return;
    }
    if (this.config.respectRobotsTxt && !this.robotsAllows(item.url)) {
      // Record it instead of dropping it silently. This is the whole point
      // of the "Blocked by robots.txt" counter — which was permanently 0
      // because the disallowed URL was never written anywhere. Mark it seen
      // so it is recorded exactly once, then persist a lightweight row.
      // Fire-and-forget to keep enqueue synchronous, matching the other
      // write paths.
      if (!this.seen.has(item.url) && this.seen.size < this.config.maxUrls) {
        this.seen.add(item.url);
        void this.dbCall<number>('upsertUrl', [
          {
            url: item.url,
            urlMalformed: isUrlMalformed(item.url) ? 1 : 0,
            urlTrap: this.trapKind(item.url),
            isExternal: this.isForeignHost(item.url),
            // Never fetched, so the extension is all there is to go on. A
            // flat 'html' put blocked scripts, styles and images in the HTML
            // / Non-Indexable counts (40 of 58 robots-blocked URLs on one
            // site were assets).
            contentKind: detectContentKind(item.url, null),
            statusCode: null,
            statusText: null,
            indexability: 'non-indexable:robots-blocked',
            indexabilityReason: 'Blocked by robots.txt',
            depth: item.depth,
          },
        ]).catch(() => {
          /* best-effort — a failed record must not break the crawl */
        });
      }
      return;
    }
    if (!this.passesUrlFilter(item.url)) return;
    if (!this.passesExtensionFilter(item.url)) return;
    if (!this.passesQueryStringFilter(item)) {
      this.queryStringsDropped++;
      return;
    }
    // Hard cap on the in-memory pending queue. Beyond this we drop new
    // discoveries — the alternative is unbounded heap growth on big
    // sitemaps / dense link graphs. `seen` still grows, but each entry
    // is ~80 bytes vs a queued item carrying the closure + URL string.
    if (
      this.config.maxQueueSize > 0 &&
      this.queue.size + this.queue.pending >= this.config.maxQueueSize
    ) {
      return;
    }

    this.seen.add(item.url);
    if (item.resourceRow) this.resourceAdmitted++;
    this.pending++;
    this.pendingItems.set(item.url, item.depth);
    this.queueRemoved.delete(item.url);
    this.queueAdded.set(item.url, item.depth);
    this.queue
      .add(() => this.fetchAndProcess(item), { priority: Crawler.priorityFor(item) })
      .catch((err: unknown) => {
        this.emit(
          'error',
          `Queue error: ${err instanceof Error ? err.message : String(err)}`,
        );
      })
      .finally(() => {
        this.pending = Math.max(0, this.pending - 1);
        // Drop from the checkpoint set whether we succeeded or failed —
        // failures are recorded in the urls table and shouldn't be
        // retried by a resumed crawl.
        this.pendingItems.delete(item.url);
        this.queueAdded.delete(item.url);
        this.queueRemoved.add(item.url);
      });
  }

  /**
   * Enqueue the internal subresources of a freshly-parsed HTML page so they
   * become their own `urls` rows (Screaming Frog "Check Images / CSS / JS").
   * Gated per-type by the `checkImages` / `checkCss` / `checkJs` config flags.
   *
   * Resources are enqueued at the *referring page's* depth (not depth+1) so a
   * page within the depth limit always has its assets crawled. Only internal
   * resources are followed; the standard `enqueue` guards (maxUrls, robots,
   * include/exclude filters, dedupe) still apply. Non-HTML responses never
   * reach the link-follow path, so resources stay leaf nodes.
   */
  /**
   * The "Store" half of a Spider → Crawl resource row. Split out because
   * the decision is needed on the write path, far from `enqueueResources`
   * where the row was chosen.
   */
  private storesResourceRow(row: NonNullable<QueueItem['resourceRow']>): boolean {
    if (row === 'css') return this.config.storeCss;
    if (row === 'js') return this.config.storeJs;
    if (row === 'image') return this.config.storeImages;
    return this.config.storeMedia;
  }

  private enqueueResources(parsed: ParsedPage, depth: number): void {
    if (this.config.checkImages) {
      for (const img of [...parsed.images, ...parsed.socialImages]) {
        // srcset / <picture> sizes are stored either way (Images tab) but
        // fetched only on request — see `crawlImageVariants`.
        if (img.variant && !this.config.crawlImageVariants) continue;
        if (img.isInternal) this.enqueue({ url: img.src, depth, resourceRow: 'image' });
        // External images: status/size are filled by the post-crawl image
        // probe (images table), which now covers external images too — so
        // a dead external/CDN image still trips "Broken Image src".
      }
    }
    // Which Spider → Crawl row governs each resource kind. Fonts ride with
    // CSS (they're declared by stylesheets and font preloads); `'other'` is
    // only ever produced by the media extractor, so it maps to Media.
    const rowFor = (kind: ContentKind): QueueItem['resourceRow'] | null => {
      if (kind === 'css' || kind === 'font') return 'css';
      if (kind === 'js') return 'js';
      if (kind === 'image') return 'image';
      if (kind === 'other') return 'media';
      return null;
    };
    const shouldFollow = (row: NonNullable<QueueItem['resourceRow']>): boolean => {
      if (row === 'css') return this.config.checkCss;
      if (row === 'js') return this.config.checkJs;
      if (row === 'image') return this.config.checkImages;
      return this.config.crawlMedia;
    };
    for (const r of parsed.resources) {
      const row = rowFor(r.kind);
      if (!row || !shouldFollow(row)) continue;
      if (r.isInternal) {
        this.enqueue({ url: r.url, depth, resourceRow: row });
      } else {
        // External CSS/JS/font resources have no dedicated probe, so route
        // them through the external-stub probe to surface their status
        // (broken third-party scripts/styles show up in Broken Links).
        this.enqueueExternal(r.url);
      }
    }
    // Iframes are documents, not subresources: crawling one is a full page
    // fetch that extracts its own links, so it goes through the ordinary
    // queue at the next depth rather than the leaf-node resource path.
    if (this.config.crawlIframes) {
      for (const f of parsed.iframes) {
        if (f.isInternal) this.enqueue({ url: f.url, depth: depth + 1 });
        else this.enqueueExternal(f.url);
      }
    }
  }

  /**
   * Mine a fetched stylesheet for the resources it references — `url(...)`
   * targets (web fonts, background / mask images) and `@import` targets
   * (nested stylesheets) — and enqueue the INTERNAL ones so they land in the
   * Internal tab. This is the path that populates the "Font" filter, since
   * most web fonts are declared in CSS `@font-face` rather than on the page.
   * External CSS-referenced assets are intentionally skipped to avoid fanning
   * out into third-party font/CDN hosts. Iteration is capped so a pathological
   * stylesheet can't stall the crawl.
   */
  private enqueueCssResources(css: string, baseUrl: string, depth: number): void {
    const opts = {
      includeSubdomains: this.config.scope === 'all-subdomains',
      cdnHosts: this.config.cdnHosts,
    };
    const seenRaw = new Set<string>();
    const consider = (raw: string | undefined): void => {
      if (!raw) return;
      const ref = raw.trim().replace(/^['"]|['"]$/g, '').trim();
      if (!ref || ref.startsWith('data:') || ref.startsWith('#')) return;
      if (seenRaw.has(ref)) return;
      seenRaw.add(ref);
      const normalized = normalizeUrl(ref, baseUrl, this.urlRewrites);
      if (!normalized || !/^https?:/.test(normalized)) return;
      if (isSameHost(baseUrl, normalized, opts)) {
        this.enqueue({ url: normalized, depth });
      }
    };
    let m: RegExpExecArray | null;
    let count = 0;
    const urlRe = /url\(\s*([^)]+?)\s*\)/gi;
    while ((m = urlRe.exec(css)) !== null && count < 500) {
      count++;
      consider(m[1]);
    }
    const importRe = /@import\s+(?:url\(\s*)?['"]?([^'")\s;]+)/gi;
    count = 0;
    while ((m = importRe.exec(css)) !== null && count < 200) {
      count++;
      consider(m[1]);
    }
  }

  /**
   * Token gate for the global requests-per-second cap (`config.maxRps`).
   * Each caller reserves the next dispatch slot on a monotonic clock and
   * sleeps until it arrives; the read-compute-write of `nextDispatchAt` is
   * synchronous (no await between), so concurrent workers get distinct,
   * evenly-spaced slots. `maxRps <= 0` disables the gate (unlimited).
   */
  private async acquireRateSlot(signal?: AbortSignal): Promise<void> {
    // A retry passes its request's signal so Stop / Pause end the wait.
    const wait = (ms: number): Promise<void> =>
      signal ? sleepUnlessAborted(ms, signal) : sleep(ms);
    // Adaptive speed (opt-in): honour a hard cooldown set by a 429/503 or a
    // `Retry-After` header before this dispatch even reserves a slot. The
    // cooldown is a *global* pause — every worker waits it out — which is
    // exactly how a server's rate-limit window works.
    if (this.config.adaptiveSpeed && this.adaptiveCooldownUntil > 0) {
      const waitCooldown = this.adaptiveCooldownUntil - Date.now();
      if (waitCooldown > 0 && !this.stopped) await wait(waitCooldown);
    }
    // A robots.txt `Crawl-delay` means "one request every N seconds to this
    // origin" — a *global* spacing, not a per-worker one. Applying it as a
    // per-worker post-request sleep (as this used to) both violated the
    // directive (20 workers → 20 requests per window) and multiplied crawl
    // time by the worker count. Folding it into the dispatch gate honours it
    // literally when the user opts in. Only reached when `respectCrawlDelay`
    // is on — `robotsCrawlDelayMs` stays 0 otherwise.
    const rpsInterval = this.config.maxRps > 0 ? 1000 / this.config.maxRps : 0;
    let minInterval = Math.max(rpsInterval, this.robotsCrawlDelayMs);
    // Adaptive slow-down: widen the dispatch interval by the current scale
    // (0.1–1). When the user left RPS unlimited (0), a base derived from the
    // concurrency ceiling gives the controller a rate to shrink from once a
    // 429 arrives — otherwise there is nothing to slow.
    if (this.config.adaptiveSpeed && this.adaptiveRateScale < 1) {
      const baseRps =
        this.config.maxRps > 0 ? this.config.maxRps : Math.max(1, this.config.maxConcurrency);
      minInterval = Math.max(minInterval, 1000 / (baseRps * this.adaptiveRateScale));
    }
    if (minInterval <= 0) return;
    const now = Date.now();
    const scheduled = Math.max(now, this.nextDispatchAt);
    this.nextDispatchAt = scheduled + minInterval;
    const waitMs = scheduled - now;
    if (waitMs > 0 && !this.stopped) await wait(waitMs);
  }

  // ==================================================================
  // Adaptive speed controller (opt-in via `config.adaptiveSpeed`).
  //
  // The fixed-rate crawler holds `maxRps` / `maxConcurrency` no matter how
  // the origin responds, so a site whose Cloudflare rate-limits (thinpo.com)
  // gets 429s the moment the first burst lands — and, because nothing backs
  // off, restarting keeps re-tripping the same penalty window. With adaptive
  // speed on, a 429/503 (or a `Retry-After`) both pauses dispatch for the
  // penalty window and permanently trims the rate a notch; a long stretch of
  // clean responses grows it back toward the configured ceiling. Every field
  // and branch here is dead unless the opt-in is set.
  // ==================================================================

  /** 429 / 503 answers seen this crawl (every attempt), adaptive or not —
   *  the UI suggests Adaptive speed when a fixed-rate crawl keeps drawing
   *  them. */
  private rateLimitedResponses = 0;
  /** Why the crawl is paused: the user, or the host going silent. */
  private pausedReason: 'user' | 'host-unresponsive' | null = null;
  /** Per host: requests in a row that got no response at all since its
   *  last answer, and whether it ever answered. */
  private noResponseStreak = new Map<string, number>();
  private hostAnswered = new Set<string>();
  /**
   * "Pause crawl if a host stops responding": this many requests in a row
   * to a host that *was* answering end with no response (after their
   * connection retries) → pause instead of burning the queue into
   * thousands of failed rows. A host that never answered (a dead external
   * domain) never trips it.
   */
  private static readonly HOST_UNRESPONSIVE_STREAK = 10;

  private noteHostAnswered(url: string): void {
    const host = hostOf(url);
    this.hostAnswered.add(host);
    this.noResponseStreak.delete(host);
  }

  private noteHostNoResponse(url: string): void {
    const host = hostOf(url);
    if (!this.hostAnswered.has(host)) return;
    const streak = (this.noResponseStreak.get(host) ?? 0) + 1;
    this.noResponseStreak.set(host, streak);
    if (
      streak >= Crawler.HOST_UNRESPONSIVE_STREAK &&
      (this.config.pauseOnHostUnresponsive ?? true) &&
      this.running &&
      !this.paused &&
      !this.stopped
    ) {
      this.emit(
        'error',
        `${host} stopped responding (${streak} requests in a row got no answer) — crawl paused. Check the site, then press Resume.`,
      );
      this.pausedReason = 'host-unresponsive';
      this.pause();
    }
  }

  /** Current fraction (down to {@link adaptiveMinScale}, up to 1) of the
   *  configured rate/concurrency in effect. */
  private adaptiveRateScale = 1;
  /** Dispatch is paused until this epoch-ms (Retry-After / 429 breather). */
  private adaptiveCooldownUntil = 0;
  /** Consecutive clean (non-limited) responses, for gradual recovery. */
  private adaptiveCleanStreak = 0;
  /** Last time the rate was cut — dedups a burst of 429s into one step. */
  private lastAdaptiveCutTs = 0;
  /**
   * Slowest the controller goes: one request every 10 s. The floor used to
   * be a tenth of the configured rate, which at 10 RPS is still 1 URL/s —
   * fast enough to keep tripping a Cloudflare rule that allows about five
   * requests per window, so the crawl stalled in back-to-back penalties
   * (thinpo.com). An absolute floor lets it find the rate the site allows.
   */
  private static readonly ADAPTIVE_MIN_RPS = 0.1;
  private static readonly ADAPTIVE_CUT_COOLDOWN_MS = 1_000;
  private static readonly ADAPTIVE_RECOVERY_STREAK = 25;
  /** Recovery multiplies the scale by this — an additive step (it was +0.1)
   *  jumps a rate near the floor 5–10× at once and re-trips the limit. */
  private static readonly ADAPTIVE_RECOVERY_FACTOR = 1.25;
  private static readonly ADAPTIVE_MAX_COOLDOWN_MS = 120_000;

  /** Base rate the scale is applied to, for user-facing rate messages. */
  private adaptiveBaseRps(): number {
    return this.config.maxRps > 0 ? this.config.maxRps : Math.max(1, this.config.maxConcurrency);
  }

  /** Scale at which the adaptive rate reaches {@link ADAPTIVE_MIN_RPS}. */
  private adaptiveMinScale(): number {
    return Math.min(1, Crawler.ADAPTIVE_MIN_RPS / this.adaptiveBaseRps());
  }

  /** When each URL last drew a 429/503 — see {@link isUrlOwnLimit}. */
  private rateLimitedAt = new Map<string, number>();
  /** URLs shown to have a limit of their own; it holds for the crawl. */
  private ownLimitUrls = new Set<string>();
  /** Per host, the send time of the latest request that came back clean. */
  private lastCleanSentAt = new Map<string, number>();

  /**
   * A 429/503 is this URL's own limit — a form page, a per-path rule, a
   * user-agent block on one route — when a request to the same host sent
   * after this URL's previous 429 came back clean: a site-wide limit would
   * have stopped that one too. Such a URL backs off alone. Treating it as
   * site-wide paused the whole crawl for two minutes per retry while every
   * other page answered 200 (thinpo.com's `/ekibe-dahil-ol/`). Records this
   * 429 for the next decision; the first one per URL can't tell, so it
   * still counts as site-wide. Once shown, it sticks for the crawl: its
   * last retries and the end-of-crawl drain often run when no other page is
   * being fetched to show it again.
   */
  private isUrlOwnLimit(url: string, sentAt: number): boolean {
    if (this.ownLimitUrls.has(url)) return true;
    const prev = this.rateLimitedAt.get(url);
    this.rateLimitedAt.set(url, sentAt);
    if (prev === undefined || (this.lastCleanSentAt.get(hostOf(url)) ?? 0) <= prev) return false;
    this.ownLimitUrls.add(url);
    return true;
  }

  /**
   * React to a rate-limit signal (HTTP 429/503, optionally with a
   * `Retry-After`). Sets the cooldown pause and, at most once per
   * {@link ADAPTIVE_CUT_COOLDOWN_MS}, halves the effective rate + concurrency.
   *
   * `sentAt` is when the limited request went out. One sent before the last
   * cut was paced by the old rate, so it says nothing about the new one:
   * it still honours the cooldown but does not cut again. Without this the
   * requests already in flight at the first 429 halved the rate once each,
   * driving it far below what the server allows.
   */
  private noteRateLimited(retryAfterMs: number | null, sentAt?: number): void {
    if (!this.config.adaptiveSpeed || !this.running) return;
    const now = Date.now();
    const cooldown =
      retryAfterMs && retryAfterMs > 0
        ? Math.min(retryAfterMs, Crawler.ADAPTIVE_MAX_COOLDOWN_MS)
        : 2_000;
    this.adaptiveCooldownUntil = Math.max(this.adaptiveCooldownUntil, now + cooldown);
    this.adaptiveCleanStreak = 0;
    if (sentAt !== undefined && sentAt < this.lastAdaptiveCutTs) return;
    if (now - this.lastAdaptiveCutTs < Crawler.ADAPTIVE_CUT_COOLDOWN_MS) return;
    this.lastAdaptiveCutTs = now;
    const prev = this.adaptiveRateScale;
    this.adaptiveRateScale = Math.max(this.adaptiveMinScale(), this.adaptiveRateScale * 0.5);
    // Concurrency is trimmed through the shared throttle map (composes with
    // thermal / multi-session sources via minimum), so this never fights the
    // OS-pressure throttle.
    this.setThrottleScale(this.adaptiveRateScale, 'adaptive');
    if (this.adaptiveRateScale !== prev) {
      this.emit(
        'info',
        `Adaptive speed: rate limited — slowing to ~${(
          this.adaptiveBaseRps() * this.adaptiveRateScale
        ).toFixed(1)} URL/s${
          retryAfterMs ? `, honouring Retry-After ${Math.round(cooldown / 1000)}s` : ''
        }`,
      );
    }
  }

  /**
   * React to a clean response. After {@link ADAPTIVE_RECOVERY_STREAK}
   * consecutive non-limited responses past the cooldown window, nudge the
   * rate + concurrency one step back toward the configured ceiling.
   */
  private noteCleanResponse(url: string, sentAt: number): void {
    if (!this.config.adaptiveSpeed || !this.running) return;
    const host = hostOf(url);
    this.lastCleanSentAt.set(host, Math.max(this.lastCleanSentAt.get(host) ?? 0, sentAt));
    if (this.adaptiveRateScale >= 1) return;
    if (Date.now() < this.adaptiveCooldownUntil) return;
    if (++this.adaptiveCleanStreak < Crawler.ADAPTIVE_RECOVERY_STREAK) return;
    this.adaptiveCleanStreak = 0;
    this.adaptiveRateScale = Math.min(1, this.adaptiveRateScale * Crawler.ADAPTIVE_RECOVERY_FACTOR);
    this.setThrottleScale(this.adaptiveRateScale, 'adaptive');
    // setThrottleScale raises the ceiling but never grows the live worker
    // count on its own; step it up by one so recovery is visible even when
    // no renderer-lag samples are arriving to drive the lag-adaptive loop.
    const ceiling = this.effectiveCeiling();
    if (this.currentConcurrency < ceiling) {
      this.currentConcurrency = Math.min(ceiling, this.currentConcurrency + 1);
      this.queue.concurrency = this.currentConcurrency;
    }
    this.emit(
      'debug',
      `Adaptive speed: recovering → ~${(this.adaptiveBaseRps() * this.adaptiveRateScale).toFixed(
        1,
      )} URL/s (concurrency ${this.currentConcurrency}/${ceiling})`,
    );
  }

  private negotiatedProtocol(url: string): Promise<string | null> {
    // The probe is a direct TLS connect. Under a proxy it would bypass the
    // proxy and expose the crawler's real address, so skip it. Otherwise it
    // resolves DNS with the same resolver as the fetch.
    const lookup = directModeLookup();
    if (!lookup) return Promise.resolve(null);
    const { host, hostname, port } = new URL(url);
    let probe = this.alpnByHost.get(host);
    if (!probe) {
      probe = probeAlpn(
        hostname.replace(/^\[|\]$/g, ''),
        Number(port) || 443,
        Math.max(2_000, this.config.requestTimeoutMs / 2),
        lookup as never,
      ).catch(() => null);
      this.alpnByHost.set(host, probe);
    }
    return probe;
  }

  private async fetchAndProcess(item: QueueItem): Promise<void> {
    if (this.stopped) return;
    // Queued before its pattern was recognised as a calendar trap.
    if (this.isCalendarTrapped(item.url) && !this.isRequested(item.url)) {
      this.calendarTrapDropped++;
      return;
    }
    this.setOp(`crawl:fetch:${item.url}`);

    // I-1 — Cooperative yield BEFORE we start work on this URL. The
    // crawler runs in the same Node event loop as Electron's IPC
    // dispatcher; without an explicit yield, two adjacent fetches
    // (each landing several DB writes) run back-to-back and any UI
    // input mesajı that arrived in between waits for both to finish.
    // `setImmediate` adds at most one event-loop tick (< 1 ms on a
    // healthy system) and lets renderer-side IPC, lag heartbeats,
    // and progress event listeners run between URLs.
    await new Promise<void>((r) => setImmediate(r));

    // Global requests-per-second cap. Gates the DISPATCH time (before the
    // timeout starts and before responseTime is measured) rather than using
    // p-queue's intervalCap, which bucket-refills in bursts and can freeze
    // the queue between windows (see the constructor's queue comment). Waits
    // are bounded by ~concurrency / maxRps, so Stop stays responsive.
    await this.acquireRateSlot();
    if (this.stopped) return;
    // Pause arrived while this task waited for its rate slot. Slots are
    // spaced 1 / maxRps apart, so at 2 rps and concurrency 20 twenty tasks
    // sit here, none in flight: pause()'s abort cannot reach them and they
    // kept fetching for ~10 s after Pause. Park the URL in the paused
    // queue, as an aborted in-flight fetch is.
    if (this.paused) {
      this.queue
        .add(() => this.fetchAndProcess(item), { priority: Crawler.priorityFor(item) })
        .catch(() => undefined);
      return;
    }
    // A retry of a URL that failed earlier (blocked, or no response): it is
    // failed again only if it fails again.
    if (this.pendingFailedUrls.delete(item.url)) this.failed--;

    const t0 = Date.now();
    const controller = new AbortController();
    this.inFlightFetchControllers.add(controller);
    const timeout = abortAfter(controller, this.config.requestTimeoutMs);
    // Wave 3 — Optional max-response-time hard cap. Distinct from
    // `requestTimeoutMs` (which is the connect+headers timeout): this
    // is an upper bound on the *total* request lifetime including body
    // download. Useful for capping individual slow pages without
    // lowering the overall fetch timeout.
    const respTimeTimer =
      this.config.maxResponseTimeMs > 0
        ? abortAfter(controller, this.config.maxResponseTimeMs)
        : null;
    // Both clocks measure one attempt; a retry's backoff runs off the clock.
    // So does the recorded response time: it is the answering attempt's,
    // not minutes of Retry-After waiting before it.
    let attemptStart = t0;
    const deadline: RequestDeadline = {
      pause: () => {
        timeout.pause();
        respTimeTimer?.pause();
      },
      restart: () => {
        attemptStart = Date.now();
        timeout.restart();
        respTimeTimer?.restart();
      },
    };

    // Set once the response's status line and headers are in: a failure
    // after that (a body cut short, a decode error) still had an answer.
    let gotResponse = false;
    try {
      // Manual redirect handling — each hop becomes its own row so the
      // Response Codes > 3xx view and `redirect_target` column are
      // populated correctly. When followRedirects is on we enqueue the
      // target, producing a full chain across multiple crawl passes.
      // Start the per-host ALPN probe beside the fetch. It has its own
      // timeout, outside this request's AbortController, and is awaited
      // only at write time, after the body is read.
      const alpnProbe = item.url.startsWith('https:') ? this.negotiatedProtocol(item.url) : null;
      const res = await this.fetchWithRetry(item.url, controller.signal, deadline);
      gotResponse = true;
      this.noteHostAnswered(item.url);

      const responseTimeMs = Date.now() - attemptStart;
      this.totalResponseTimeMs += responseTimeMs;

      // Wave 3 — Optional max file size filter. When the response's
      // declared `Content-Length` exceeds the configured ceiling we
      // discard the body and record a size-cap notice. The page row
      // is still created so links to it aren't lost; only the body
      // and downstream parsing are skipped.
      if (this.config.maxFileSizeBytes > 0) {
        const lenHeader = res.headers.get('content-length');
        const declaredLen = lenHeader ? Number.parseInt(lenHeader, 10) : NaN;
        if (Number.isFinite(declaredLen) && declaredLen > this.config.maxFileSizeBytes) {
          try {
            await res.body?.cancel();
          } catch {
            /* ignore */
          }
          this.failed++;
          this.emit(
            'warn',
            `Skipped ${item.url}: Content-Length ${declaredLen} > maxFileSizeBytes ${this.config.maxFileSizeBytes}`,
          );
          await this.dbCall<number>('upsertUrl', [
            {
              url: item.url,
              urlMalformed: isUrlMalformed(item.url) ? 1 : 0,
              urlTrap: this.trapKind(item.url),
              isExternal: this.isForeignHost(item.url),
              contentKind: 'other',
              statusCode: res.status,
              statusText: 'size-cap-exceeded',
              indexability: 'non-indexable:client-error',
              indexabilityReason: `Body skipped — Content-Length ${declaredLen} exceeds maxFileSizeBytes`,
              responseTimeMs,
              depth: item.depth,
              contentLength: declaredLen,
            },
          ]);
          return;
        }
      }
      this.responseSamples++;

      const statusCode = res.status;
      const contentType = res.headers.get('content-type');
      // Surface 4xx / 5xx in the log panel so users can see WAF / bot
      // responses (403 from Cloudflare, 429 rate limits, 503 outages, …).
      // Seed-URL non-2xx is escalated to error because the crawl will
      // produce zero pages without it.
      if (statusCode >= 400) {
        const isSeed = item.depth === 0 && item.url === this.config.startUrl;
        const serverHint = res.headers.get('server');
        const cfRay = res.headers.get('cf-ray');
        const wafHint = cfRay
          ? ` [Cloudflare ${cfRay}]`
          : serverHint
            ? ` [server: ${serverHint}]`
            : '';
        this.emit(
          isSeed ? 'error' : 'warn',
          `HTTP ${statusCode} on ${item.url}${wafHint} — likely ${
            statusCode === 403
              ? 'bot/WAF block (try a browser-like User-Agent in Settings)'
              : statusCode === 429
                ? res.ownRateLimit
                  ? 'limited on this URL only (other pages answer normally; check its User-Agent or per-path rules)'
                  : 'rate limited (lower max RPS / concurrency in Settings)'
                : statusCode === 451
                  ? 'legal block / geofence'
                  : statusCode >= 500
                    ? 'server error'
                    : 'client error'
          }`,
        );
      }
      // Adaptive speed: let the final response of every URL steer the rate —
      // a 429/503 slows it (and honours any Retry-After), a clean response
      // counts toward recovering it. No-op unless the opt-in is set.
      if (this.config.adaptiveSpeed) {
        if (statusCode === 429 || statusCode === 503) {
          // A limit on this URL alone leaves the crawl's pace untouched.
          if (!res.ownRateLimit) {
            this.noteRateLimited(parseRetryAfterMs(res.headers.get('retry-after')), attemptStart);
          }
        } else if (statusCode < 400) {
          this.noteCleanResponse(item.url, attemptStart);
        }
      }
      // Bot protection answered instead of the page. Recorded as "not
      // crawled" (NULL status, unknown indexability) rather than as the
      // page's 4xx — see `detectBotProtection`. The URL stays pending, so
      // the end-of-crawl drain asks for it once more (such blocks often
      // lift after a pause), and a later Start retries it again. An error
      // the headers don't settle has its body head read here to find the
      // vendor's block page — nothing below needs a 4xx/5xx body.
      const blockVerdict = await detectBlockedResponse(res);
      if (blockVerdict) {
        const botBlock = blockVerdict.label;
        try {
          await res.body?.cancel();
        } catch {
          /* ignore */
        }
        // A geo block is about where the crawl comes from, not how fast:
        // slowing down would cost every other page and lift nothing.
        if (
          this.config.adaptiveSpeed &&
          statusCode !== 429 &&
          statusCode !== 503 &&
          blockVerdict.kind !== 'geo'
        ) {
          this.noteRateLimited(null, attemptStart);
        }
        this.failed++;
        this.pendingFailedUrls.add(item.url);
        await this.dbCall<number>('upsertUrl', [
          {
            url: item.url,
            urlMalformed: isUrlMalformed(item.url) ? 1 : 0,
            urlTrap: this.trapKind(item.url),
            isExternal: this.isForeignHost(item.url),
            // The challenge page is HTML whatever the URL was; classify by
            // the URL, as the robots-blocked path does.
            contentKind: detectContentKind(item.url, null),
            statusCode: null,
            statusText: botBlock,
            indexability: 'unknown:bot-blocked',
            indexabilityReason: `Blocked by bot protection — ${botBlock}`,
            responseTimeMs,
            depth: item.depth,
          },
        ]);
        return;
      }
      const contentLengthHeader = res.headers.get('content-length');
      const xRobotsTag = res.headers.get('x-robots-tag');
      // Security / performance headers — captured per URL for the Security
      // issue filters and the URL Details panel.
      const hsts = res.headers.get('strict-transport-security');
      const xFrameOptions = res.headers.get('x-frame-options');
      const xContentTypeOptions = res.headers.get('x-content-type-options');
      const contentEncoding = res.headers.get('content-encoding');
      const csp = res.headers.get('content-security-policy');
      const referrerPolicy = res.headers.get('referrer-policy');
      const permissionsPolicy = res.headers.get('permissions-policy');
      // CORS — captured raw so the issue filters can reason about wildcard
      // + credentials misconfigurations and the URL Details panel can show
      // the values verbatim. `Access-Control-Allow-Headers` is sometimes
      // very long (every API field listed); truncated to 1 KB to keep the
      // row size predictable.
      const corsAllowOrigin = res.headers.get('access-control-allow-origin');
      const corsAllowCredentialsHeader = res.headers.get('access-control-allow-credentials');
      const corsAllowCredentials =
        corsAllowCredentialsHeader === null
          ? -1
          : corsAllowCredentialsHeader.trim().toLowerCase() === 'true'
            ? 1
            : 0;
      const corsAllowMethods = res.headers.get('access-control-allow-methods');
      const corsAllowHeadersRaw = res.headers.get('access-control-allow-headers');
      const corsAllowHeaders =
        corsAllowHeadersRaw && corsAllowHeadersRaw.length > 1024
          ? `${corsAllowHeadersRaw.slice(0, 1024)}…`
          : corsAllowHeadersRaw;
      // Stack auditing — captured raw, no parsing. Sites typically return
      // `nginx/1.25.0`, `cloudflare`, `Apache/2.4.41`, `Microsoft-IIS/10`.
      const serverHeader = res.headers.get('server');
      // `Link: <url>; rel="canonical"` HTTP response header — Google honours
      // this in addition to (and equal weight to) the HTML <link rel=canonical>.
      // PDFs and other non-HTML resources can only express canonicals here.
      const linkHeader = res.headers.get('link');
      const canonicalHttpRaw = parseLinkRelCanonical(linkHeader);
      const canonicalHttp = canonicalHttpRaw
        ? normalizeUrl(canonicalHttpRaw, item.url, this.urlRewrites)
        : null;

      // HTTP protocol. undici doesn't surface the negotiated ALPN protocol
      // on Response, so HTTPS hosts get one ALPN handshake each; an Alt-Svc
      // h3 advertisement still wins. A failed or skipped probe stores null
      // (unknown), not 'http/1.1'. Plain-HTTP URLs keep the Alt-Svc reading.
      const altSvcProtocol = detectHttpProtocol(res.headers.get('alt-svc'));
      const httpProtocolProbe =
        altSvcProtocol === 'h3' || !alpnProbe ? Promise.resolve(altSvcProtocol) : alpnProbe;
      // Awaited at write time. Stop (and Clear, which stops first) rejects
      // the wait, so the catch branch's stopped-abort guard skips the write
      // instead of resurrecting a cleared row. A timeout abort does not:
      // the body is already read.
      const httpProtocol = (): Promise<string | null> =>
        new Promise((resolve, reject) => {
          const onAbort = (): void => {
            if (this.stopped) reject(new Error('crawler stopped'));
          };
          controller.signal.addEventListener('abort', onAbort, { once: true });
          void httpProtocolProbe.then((value) => {
            controller.signal.removeEventListener('abort', onAbort);
            if (this.stopped) reject(new Error('crawler stopped'));
            else resolve(value);
          });
        });

      // Query-string length — characters after the first `?` (no `?` → 0).
      const qIdx = item.url.indexOf('?');
      const queryStringLength = qIdx >= 0 ? item.url.length - qIdx - 1 : 0;

      // Keep-alive: HTTP/1.1 default is keep-alive; absence of an explicit
      // `Connection: close` is good. HTTP/2 multiplexes a single connection
      // — keep-alive is implicit and always true. We treat anything except
      // `Connection: close` as keep-alive enabled.
      const connectionHeader = (res.headers.get('connection') ?? '').toLowerCase();
      const keepAlive = !connectionHeader.includes('close');

      const kind = errorAnswerKind(item.url, statusCode) ?? detectContentKind(item.url, contentType);

      // Materialize all response headers once — used for the HTTP Headers
      // tab in the URL Details panel. Built before each upsertUrl so we
      // can also call setUrlHeaders right after we have a urlId.
      const allHeaders: [string, string][] = [];
      res.headers.forEach((v, k) => allHeaders.push([k, v]));

      // Cookie security analysis — Set-Cookie response headers, parsed
      // into per-cookie rows so we can count missing Secure / HttpOnly /
      // SameSite flags. Cookie values themselves are never stored.
      // Wave 9 — Honour the cookie policy: `reject-all` skips analysis
      // entirely (zeros for the missing-flag counters); `block-third-
      // party` still records flag counts but only for cookies whose
      // Domain attribute matches the page's registrable domain (or is
      // absent — implicit first-party). `accept-all` keeps the legacy
      // behaviour of analysing every Set-Cookie regardless of scope.
      const cookieSummary = (() => {
        if (this.config.cookiePolicy === 'reject-all') {
          return {
            count: 0,
            insecureCount: 0,
            noHttpOnlyCount: 0,
            noSameSiteCount: 0,
          };
        }
        const setCookies = extractSetCookies(allHeaders);
        if (this.config.cookiePolicy === 'block-third-party') {
          // First-party = same registrable domain (last two labels).
          let pageRoot = '';
          try {
            pageRoot = new URL(item.url).hostname.split('.').slice(-2).join('.').toLowerCase();
          } catch {
            // fall through, no filter
          }
          if (pageRoot) {
            const filtered = setCookies.filter((sc) => {
              const m = /;\s*Domain=([^;]+)/i.exec(sc);
              if (!m) return true; // no Domain attribute = implicit first-party
              const domain = m[1]!.trim().toLowerCase().replace(/^\./, '');
              return domain.endsWith(pageRoot);
            });
            return analyseCookies(filtered);
          }
        }
        return analyseCookies(setCookies);
      })();

      // TTFB on the successful attempt (excludes retry overhead). Falls
      // back to total response time if for any reason ttfbMs wasn't set
      // (defensive — fetchWithRetry always assigns it).
      const ttfbMs = (res as { ttfbMs?: number }).ttfbMs ?? responseTimeMs;

      // 3xx redirect — record hop, optionally enqueue target, stop.
      if (statusCode >= 300 && statusCode < 400) {
        try {
          await res.text();
        } catch {
          /* ignore */
        }
        const locationHeader = res.headers.get('location');
        const target = locationHeader
          ? normalizeUrl(locationHeader, item.url, this.urlRewrites)
          : null;
        const redirectUrlId = await this.dbCall<number>('upsertUrl', [
          {
            url: item.url,
            urlMalformed: isUrlMalformed(item.url) ? 1 : 0,
            urlTrap: this.trapKind(item.url),
            isExternal: this.isForeignHost(item.url),
            contentKind: kind,
            statusCode,
            statusText: null,
            indexability: 'non-indexable:redirect',
            indexabilityReason: target ? `Redirects to ${target}` : `HTTP ${statusCode}`,
            contentType,
            contentLength: parseIntSafe(contentLengthHeader),
            xRobotsTag,
            responseTimeMs,
            ttfbMs,
            depth: item.depth,
            redirectTarget: target,
            hsts,
            xFrameOptions,
            xContentTypeOptions,
            contentEncoding,
            csp,
            referrerPolicy,
            permissionsPolicy,
            corsAllowOrigin,
            corsAllowCredentials,
            corsAllowMethods,
            corsAllowHeaders,
            canonicalHttp,
            cookiesCount: cookieSummary.count,
            cookiesInsecure: cookieSummary.insecureCount,
            cookiesNoHttpOnly: cookieSummary.noHttpOnlyCount,
            cookiesNoSameSite: cookieSummary.noSameSiteCount,
            httpProtocol: await httpProtocol(),
            queryStringLength,
            keepAlive,
            serverHeader,
          },
        ]);
        if (redirectUrlId) await this.dbCall<void>('setUrlHeaders', [redirectUrlId, allHeaders]);
        this.crawled++;
        if (this.config.followRedirects && target) {
          // Hard cap on hop count — if the queued item already exceeds
          // `maxRedirects` we stop following the chain. Each enqueued
          // hop carries an integer that we increment here. Items
          // discovered via link extraction always start at 0.
          const hopCount = (item.redirectHopCount ?? 0) + 1;
          if (this.config.maxRedirects > 0 && hopCount > this.config.maxRedirects) {
            this.emit(
              'info',
              `Redirect chain capped at ${this.config.maxRedirects} hops: ${item.url} → … → (stopped)`,
            );
            return;
          }
          // An off-site hop is checked, not crawled through, whichever
          // route reached it — wa.me → api.whatsapp.com included.
          const admit = this.admitTarget(target);
          if (admit) {
            this.enqueue({
              url: target,
              depth: item.depth,
              redirectHopCount: hopCount,
              checkOnly: admit === 'check',
            });
          } else {
            // Out of scope and not checked: record the target as an
            // external stub so the hop chain is visible in Outlinks.
            this.enqueueExternal(target);
          }
        }
        return;
      }

      if (kind !== 'html' || statusCode >= 400) {
        // Non-HTML / error responses are normally body-less in our model.
        // Exception: JSON responses (`application/json` APIs) are routed to
        // the JSONPath custom-extraction path — the only place non-HTML
        // bodies are parsed. We capture the body once so a configured
        // jsonpath rule can read it; otherwise it's drained and discarded.
        const needsJsonExtraction =
          statusCode < 400 &&
          (this.config.customExtractionRules ?? []).some((r) => r.type === 'jsonpath');
        // We also read the body for a successful CSS resource so we can mine
        // its `url(...)` / `@import` references (fonts, background images,
        // nested stylesheets) and crawl the internal ones — this is what
        // actually populates the Internal tab's "Font" filter.
        const needsCssParse =
          kind === 'css' &&
          statusCode >= 200 &&
          statusCode < 300 &&
          this.config.checkCss;
        // Otherwise only download the body when a JSONPath rule needs it.
        // `contentLength` is read from the Content-Length header (below), not
        // the body, so for plain resources (images, fonts, JS, PDFs) we
        // discard the stream without buffering megabytes into memory — this is
        // what makes "Check Images / CSS / JS" resource crawling lightweight.
        let nonHtmlBody = '';
        let contentLength = parseIntSafe(contentLengthHeader);
        if (needsJsonExtraction || needsCssParse) {
          try {
            nonHtmlBody = await res.text();
          } catch {
            /* ignore */
          }
          if (contentLength === null && nonHtmlBody) contentLength = Buffer.byteLength(nonHtmlBody);
        } else if (
          contentLength === null &&
          statusCode >= 200 &&
          statusCode < 300 &&
          SIZED_RESOURCE_KINDS.has(kind) &&
          // Not for a resource whose row isn't stored (below): nothing
          // would record the number.
          !(item.resourceRow && !this.storesResourceRow(item.resourceRow))
        ) {
          // No Content-Length (chunked): an image row with an empty size
          // leaves every image-weight check blind, so count the bytes as
          // they stream past instead of dropping them unmeasured.
          contentLength = await countBodyBytes(res, effectiveBodyCap(this.config.maxFileSizeBytes));
        } else {
          try {
            await res.body?.cancel();
          } catch {
            /* ignore */
          }
        }
        let jsonExtraction: Record<string, unknown> | null = null;
        if (needsJsonExtraction) {
          const ctLower = (contentType ?? '').toLowerCase();
          const looksJson = ctLower.includes('json') || /^\s*[[{]/.test(nonHtmlBody);
          if (looksJson) {
            try {
              jsonExtraction = runJsonExtractionRules(nonHtmlBody, this.config.customExtractionRules);
            } catch {
              jsonExtraction = null;
            }
          }
        }
        const indexability: Indexability =
          statusCode >= 500
            ? 'non-indexable:server-error'
            : statusCode >= 400
              ? 'non-indexable:client-error'
              : 'indexable';
        // Spider → Crawl "Store" for the row that queued this resource.
        // Turning it off keeps the fetch — which is what validates the
        // resource loads and what lets a stylesheet be mined for its
        // `@font-face` targets — but drops the URL row, so the Internal
        // tab isn't buried under a few hundred assets. Anything not
        // enqueued as a resource has no `resourceRow` and is unaffected.
        if (item.resourceRow && !this.storesResourceRow(item.resourceRow)) {
          this.crawled++;
          if (needsCssParse && nonHtmlBody) {
            this.enqueueCssResources(nonHtmlBody, item.url, item.depth);
          }
          return;
        }
        const nonHtmlUrlId = await this.dbCall<number>('upsertUrl', [
          {
            url: item.url,
            urlMalformed: isUrlMalformed(item.url) ? 1 : 0,
            urlTrap: this.trapKind(item.url),
            isExternal: this.isForeignHost(item.url),
            contentKind: kind,
            statusCode,
            statusText: null,
            indexability,
            indexabilityReason: indexability === 'indexable' ? null : `HTTP ${statusCode}`,
            contentType,
            extractionResults: jsonExtraction ? JSON.stringify(jsonExtraction) : null,
            contentLength,
            xRobotsTag,
            responseTimeMs,
            ttfbMs,
            depth: item.depth,
            hsts,
            xFrameOptions,
            xContentTypeOptions,
            contentEncoding,
            csp,
            referrerPolicy,
            permissionsPolicy,
            corsAllowOrigin,
            corsAllowCredentials,
            corsAllowMethods,
            corsAllowHeaders,
            canonicalHttp,
            cookiesCount: cookieSummary.count,
            cookiesInsecure: cookieSummary.insecureCount,
            cookiesNoHttpOnly: cookieSummary.noHttpOnlyCount,
            cookiesNoSameSite: cookieSummary.noSameSiteCount,
            httpProtocol: await httpProtocol(),
            queryStringLength,
            keepAlive,
            serverHeader,
          },
        ]);
        if (nonHtmlUrlId) await this.dbCall<void>('setUrlHeaders', [nonHtmlUrlId, allHeaders]);
        this.crawled++;
        if (needsCssParse && nonHtmlBody) {
          this.enqueueCssResources(nonHtmlBody, item.url, item.depth);
        }
        return;
      }

      const capRead = await readBodyCapped(res, this.config.maxFileSizeBytes);
      if (capRead.overCap) {
        // Chunked/streaming HTML with no Content-Length blew past the cap.
        // Mirror the declared-length skip branch: keep the row (so inlinks
        // survive) but drop the body and downstream parsing.
        this.failed++;
        this.emit(
          'warn',
          `Skipped ${item.url}: streamed body exceeded the ${effectiveBodyCap(
            this.config.maxFileSizeBytes,
          )} byte body cap`,
        );
        await this.dbCall<number>('upsertUrl', [
          {
            url: item.url,
            urlMalformed: isUrlMalformed(item.url) ? 1 : 0,
            urlTrap: this.trapKind(item.url),
            isExternal: this.isForeignHost(item.url),
            contentKind: 'other',
            statusCode,
            statusText: 'size-cap-exceeded',
            indexability: 'non-indexable:client-error',
            indexabilityReason: `Body skipped — streamed size exceeds the ${effectiveBodyCap(
              this.config.maxFileSizeBytes,
            )} byte body cap`,
            responseTimeMs,
            depth: item.depth,
          },
        ]);
        return;
      }
      const body = decodeBody(capRead.bytes, contentType);
      // Decoded size, not Content-Length: under gzip/br the header is the
      // compressed transfer size, so the page-size checks would depend on
      // the server's compression and framing.
      const bodyLength = capRead.bytes.length;

      // V2 Faz 1 — JavaScript rendering pass. When `renderingMode === 'js'`
      // and the host injected a Playwright renderer, fetch the post-JS DOM
      // and use it for link extraction + extraction rules. The raw HTTP body
      // stays in `url_sources.body`; the rendered DOM goes to
      // `url_sources.rendered_body`. Render failure is non-fatal — we fall
      // back to the static HTML so the crawl never stalls on a single page.
      let parseBody = body;
      let renderedHtml: string | null = null;
      let renderMs = 0;
      let renderScreenshots:
        | { fullpage?: string; fold?: string; mobile?: string }
        | null = null;
      let renderLcp:
        | {
            selector: string;
            tagName: string;
            width: number;
            height: number;
            coverage: number;
            resourceUrl: string | null;
          }
        | null = null;
      let renderMobile:
        | { ok: boolean; overflowPx: number; hasViewportMeta: boolean }
        | null = null;
      let renderSpaRoutes: string[] = [];
      let renderA11y:
        | {
            lowContrast: number;
            sampled: number;
            focusSuppressed: boolean;
            smallFont: number;
            tapTargetsSmall: number;
            tapTargetsSampled: number;
          }
        | null = null;
      if (
        this.config.renderingMode === 'js' &&
        this.renderUrlHook &&
        statusCode < 400
      ) {
        this.setOp(`crawl:render:${item.url}`);
        try {
          // We pass `null` for urlId here — the writeFetchedUrl call
          // hasn't happened yet so we don't have one. The host can
          // either generate a temp id, or use the URL string as the
          // sidecar filename key. Screenshot paths are returned by
          // the host so the crawler can persist them after upsert.
          const renderRes = await this.renderUrlHook(
            item.url,
            null,
            controller.signal,
          );
          renderMs = renderRes.timingMs;
          if (renderRes.navigatedTo) {
            // The page replaced itself while rendering (meta refresh, JS
            // redirect): the DOM, screenshots and audits are the
            // destination's. Recording them under this URL gave it the
            // destination's title / H1 / content — a "duplicate" of the
            // target and a meta refresh nobody saw. Keep the served HTML,
            // which still carries the refresh / redirect the checks read.
            this.emit(
              'debug',
              `JS render of ${item.url} ended on ${renderRes.navigatedTo} — using the served HTML`,
            );
          } else if (renderRes.ok && renderRes.html) {
            parseBody = renderRes.html;
            renderedHtml = renderRes.html;
          } else if (renderRes.error) {
            this.emit(
              'warn',
              `JS render failed for ${item.url}: ${renderRes.error} (falling back to static HTML)`,
            );
          }
          if (!renderRes.navigatedTo) {
            if (renderRes.screenshots) renderScreenshots = renderRes.screenshots;
            if (renderRes.spaRoutes?.length) renderSpaRoutes = renderRes.spaRoutes;
            if (renderRes.lcp) renderLcp = renderRes.lcp;
            if (renderRes.mobileUsability) renderMobile = renderRes.mobileUsability;
            if (renderRes.a11y) renderA11y = renderRes.a11y;
          }
        } catch (err) {
          this.emit(
            'warn',
            `JS render threw for ${item.url}: ${err instanceof Error ? err.message : String(err)} (falling back to static HTML)`,
          );
        }
      }

      // Hand parsing to the worker pool when injected by the desktop
      // host; the CLI's default is the inline `parseHtml`. The
      // crawler doesn't care which one runs as long as the result
      // shape matches.
      this.setOp(`crawl:parse:${item.url}`);
      const parsed = await this.parsePage(parseBody, item.url, {
        includeSubdomains: this.config.scope === 'all-subdomains',
        cdnHosts: this.config.cdnHosts,
        customSearchTerms: this.config.customSearchTerms,
        urlRewrites: this.urlRewrites,
        customExtractionRules: this.config.customExtractionRules,
        contentAreaSelector: this.config.contentAreaSelector,
        excludeLinkPositions: this.config.excludeLinkPositions,
        excludeLinkSelectors: this.config.excludeLinkSelectors,
      });

      // A bot challenge served with 200: recorded as blocked like the
      // header-marked ones above, not as an indexable page whose links
      // never existed. Checked on what was parsed, so a JS render that got
      // past the interstitial counts as the page. It stays pending, so the
      // end-of-crawl drain asks for it once more.
      const challenge = detectChallengePage(statusCode, parsed.title, parsed.wordCount, parseBody);
      if (challenge) {
        if (this.config.adaptiveSpeed) this.noteRateLimited(null, attemptStart);
        this.failed++;
        this.pendingFailedUrls.add(item.url);
        await this.dbCall<number>('upsertUrl', [
          {
            url: item.url,
            urlMalformed: isUrlMalformed(item.url) ? 1 : 0,
            urlTrap: this.trapKind(item.url),
            isExternal: this.isForeignHost(item.url),
            contentKind: detectContentKind(item.url, null),
            statusCode: null,
            statusText: challenge,
            indexability: 'unknown:bot-blocked',
            indexabilityReason: `Blocked by bot protection — ${challenge}`,
            responseTimeMs,
            depth: item.depth,
          },
        ]);
        return;
      }

      // Charset resolution — prefer the document's own declaration (HTML5
      // `<meta charset>` or legacy `<meta http-equiv>`); fall back to the
      // HTTP Content-Type header's `charset=` parameter so older sites
      // without a meta still surface a value.
      let charset: string | null = parsed.charset;
      const headerCharset = contentType
        ? (contentType.toLowerCase().match(/charset\s*=\s*([^\s;]+)/)?.[1] ?? null)
        : null;
      if (!charset && headerCharset) charset = headerCharset;
      // Both declarations, canonicalised, for the mismatch check. When
      // they disagree the browser obeys the header and the page renders
      // in the wrong encoding — the declared one in the document never
      // gets a say.
      const httpCharset = canonicalCharset(headerCharset);
      const metaCharset = canonicalCharset(parsed.charset);

      // What JavaScript does to <title> and robots. In rendering mode the
      // page was parsed from the rendered DOM, so the served HTML is the
      // reference; in text mode the inline scripts are the only evidence.
      const sameTitle = (a: string | null, b: string | null): boolean =>
        (a ?? '').replace(/\s+/g, ' ').trim() === (b ?? '').replace(/\s+/g, ' ').trim();
      let jsNoindex = 0;
      let jsTitleChanged = 0;
      let jsTitle: string | null = null;
      if (renderedHtml) {
        const served = readServedHeadSignals(body);
        if (parsed.hasNoindex && !served.noindex) jsNoindex = 2;
        if (parsed.title && !sameTitle(parsed.title, served.title)) {
          jsTitleChanged = 2;
          jsTitle = parsed.title;
        }
      } else {
        if (parsed.jsNoindexWrite && !parsed.hasNoindex) jsNoindex = 1;
        if (parsed.jsTitleWrite && (parsed.jsTitle === null || !sameTitle(parsed.jsTitle, parsed.title))) {
          jsTitleChanged = 1;
          jsTitle = parsed.jsTitle;
        }
      }

      // Honour bot-scoped directives correctly: `X-Robots-Tag: bingbot:
      // noindex` must NOT mark a page Google indexes as non-indexable.
      const headerDirectives = xRobotsTag
        ? xRobotsTagDirectives(xRobotsTag, robotsUserAgentToken(this.config.userAgent))
        : { noindex: false, nofollow: false };
      const headerNoindex = headerDirectives.noindex;

      let indexability: Indexability = 'indexable';
      let reason: string | null = null;
      if (parsed.hasNoindex) {
        indexability = 'non-indexable:noindex';
        reason = 'meta robots: noindex';
      } else if (headerNoindex) {
        indexability = 'non-indexable:noindex';
        reason = 'X-Robots-Tag: noindex';
      } else if (parsed.canonicalResolved && parsed.canonicalResolved !== item.url) {
        indexability = 'non-indexable:canonical';
        reason = `canonical points to ${parsed.canonical}`;
      } else if (!parsed.canonical && canonicalHttp && canonicalHttp !== item.url) {
        // No HTML canonical, but the HTTP `Link` header points elsewhere —
        // Google still treats the page as canonicalised to that target.
        indexability = 'non-indexable:canonical';
        reason = `HTTP canonical points to ${canonicalHttp}`;
      }

      // Respect-Nofollow default (Screaming-Frog style): `rel="nofollow"`
      // links are treated as hints that exist only for search engines, so
      // we drop them from persistence and from the crawl graph entirely.
      // Opt-in via `storeNofollowLinks` if the user wants them recorded.
      const storableLinks = this.config.storeNofollowLinks
        ? parsed.links
        : parsed.links.filter((l) => !l.rel?.includes('nofollow'));

      // Spider → Crawl "Store" for the two hyperlink rows. `storableLinks`
      // itself stays whole: traversal below and the page's outlink count
      // both describe what the page declared, which doesn't change just
      // because the user stopped recording one side of the graph.
      // A missing flag (a config assembled outside the Settings dialog —
      // an older saved project, an MCP override) means "store", never
      // "drop": a silently empty link graph is the worse failure.
      const storeInternalLinks = this.config.storeInternalLinks ?? true;
      const storeExternalLinks = this.config.storeExternalLinks ?? true;
      const persistedLinks: DiscoveredLink[] = [];
      if (storeInternalLinks || storeExternalLinks) {
        for (const l of storableLinks) {
          const keep = l.isInternal ? storeInternalLinks : storeExternalLinks;
          if (keep) persistedLinks.push(l);
        }
      }
      // Iframes join the link graph as `other`, so they show up in the
      // page's Outlinks and a dead embed surfaces in Broken Links. They
      // are excluded from `outlinks` above — an embed is not a hyperlink,
      // and counting it would move every "Too Many Links" verdict.
      if (this.config.storeIframes) {
        for (const f of parsed.iframes) {
          persistedLinks.push({
            fromUrl: item.url,
            toUrl: f.url,
            type: 'other',
            anchor: null,
            altText: null,
            rel: null,
            target: null,
            pathType: 'absolute',
            linkPath: null,
            linkPosition: 'content',
            linkOrigin: 'html',
            isInternal: f.isInternal,
          });
        }
      }
      // Malformed hrefs recorded verbatim. They can never resolve to a
      // crawled URL, so the broken-link join reports every one of them —
      // which is the whole point of asking for them.
      if (this.config.crawlInvalidLinks) {
        for (const raw of parsed.invalidLinks) {
          persistedLinks.push({
            fromUrl: item.url,
            toUrl: raw,
            type: 'other',
            anchor: null,
            altText: null,
            rel: null,
            target: null,
            pathType: 'absolute',
            linkPath: null,
            linkPosition: 'content',
            linkOrigin: 'html',
            isInternal: true,
          });
        }
      }

      // Phase 1b — Build the entire per-URL write payload up front and
      // ship it across the writer-worker boundary in one shot. The
      // worker runs the upsert + headers + body snapshot + links +
      // images inside a single SQLite transaction; the main thread
      // never blocks on `.run()` for the duration of those writes.
      // Falls back to an inline transaction in the no-worker (CLI)
      // case via the default `writeFetchedUrl` injected in the
      // constructor.
      // Before the write, so a page that completes a calendar trap is
      // itself stored with the trap flag.
      if (statusCode >= 200 && statusCode < 300) this.observeCalendarPage(item.url, parsed.simhash);
      // An external page fetched by "Check External Links" keeps its own
      // row (status, title, response time) but records nothing it points
      // at. Its links were classified against ITS host, so stored they'd
      // turn Instagram's pages into "internal" link targets (which the
      // end-of-crawl drain then crawls), its images into site images, its
      // og:image into a probe. The empty lists are written as "has none",
      // which also clears what an earlier crawl stored for it.
      const foreignPage = this.isForeignHost(item.url);
      this.setOp(`crawl:write:${item.url}`);
      const { urlId } = await this.writeFetchedUrl({
        upsert: {
          url: item.url,
          urlMalformed: isUrlMalformed(item.url) ? 1 : 0,
          urlTrap: this.trapKind(item.url),
          isExternal: this.isForeignHost(item.url),
          contentKind: 'html',
          statusCode,
          statusText: null,
          indexability,
          indexabilityReason: reason,
          title: parsed.title,
          metaDescription: parsed.metaDescription,
          h1: parsed.h1,
          h1Count: parsed.h1Count,
          h2Count: parsed.h2Count,
          h3Count: parsed.h3Count,
          h4Count: parsed.h4Count,
          h5Count: parsed.h5Count,
          h6Count: parsed.h6Count,
          wordCount: parsed.wordCount,
          // Spider → Crawl "Store" columns. Indexability was already
          // decided above from the live values, so switching a row off
          // empties its tab without silently re-labelling pages as
          // indexable — the verdict and the evidence stay in agreement.
          canonical: this.config.storeCanonicals ? parsed.canonical : null,
          canonicalResolved: this.config.storeCanonicals ? parsed.canonicalResolved : null,
          canonicalCount: this.config.storeCanonicals ? parsed.canonicalCount : 0,
          canonicalDistinctCount: this.config.storeCanonicals
            ? parsed.canonicalDistinctCount
            : 0,
          canonicalCrossDomain:
            this.config.storeCanonicals && parsed.canonicalCrossDomain ? 1 : 0,
          canonicalHttp: this.config.storeCanonicals ? canonicalHttp : null,
          metaRobots: parsed.metaRobots,
          xRobotsTag,
          contentType,
          contentLength: bodyLength,
          responseTimeMs,
          ttfbMs,
          depth: item.depth,
          outlinks: storableLinks.length,
          imagesCount: parsed.imageCount,
          imagesMissingAlt: parsed.imagesMissingAlt,
          lang: parsed.lang,
          viewport: parsed.viewport,
          ogTitle: parsed.ogTitle,
          ogDescription: parsed.ogDescription,
          ogImage: parsed.ogImage,
          ogImageSrc: parsed.ogImageSrc,
          ogType: parsed.ogType,
          ogUrl: parsed.ogUrl,
          ogSiteName: parsed.ogSiteName,
          ogLocale: parsed.ogLocale,
          twitterCard: parsed.twitterCard,
          twitterTitle: parsed.twitterTitle,
          twitterDescription: parsed.twitterDescription,
          twitterImage: parsed.twitterImage,
          twitterImageSrc: parsed.twitterImageSrc,
          metaKeywords: parsed.metaKeywords,
          metaAuthor: parsed.metaAuthor,
          metaGenerator: parsed.metaGenerator,
          themeColor: parsed.themeColor,
          hsts,
          xFrameOptions,
          xContentTypeOptions,
          contentEncoding,
          csp,
          referrerPolicy,
          permissionsPolicy,
          // Read for every response above, but only the redirect and
          // non-HTML rows stored them — so both CORS checks never fired on
          // the pages they mostly concern.
          corsAllowOrigin,
          corsAllowCredentials,
          corsAllowMethods,
          corsAllowHeaders,
          customSearchHits:
            Object.keys(parsed.customSearchHits).length > 0
              ? JSON.stringify(parsed.customSearchHits)
              : null,
          schemaTypes: parsed.schemaTypes.length > 0 ? parsed.schemaTypes.join(', ') : null,
          schemaBlockCount: parsed.schemaBlockCount,
          schemaInvalidCount: parsed.schemaInvalidCount,
          paginationNext: this.config.storePagination ? parsed.paginationNext : null,
          paginationPrev: this.config.storePagination ? parsed.paginationPrev : null,
          hreflangs:
            this.config.storeHreflang && parsed.hreflangs.length > 0
              ? JSON.stringify(parsed.hreflangs)
              : null,
          hreflangCount: this.config.storeHreflang ? parsed.hreflangs.length : 0,
          videos: parsed.videos.length > 0 ? JSON.stringify(parsed.videos) : null,
          amphtml: this.config.storeAmp ? parsed.amphtml : null,
          ampPage: this.config.storeAmp ? parsed.ampPage : false,
          ampValidationErrors:
            this.config.storeAmp && parsed.ampValidationErrors.length > 0
              ? JSON.stringify(parsed.ampValidationErrors)
              : null,
          mobileAlternate: this.config.storeMobileAlternate
            ? parsed.mobileAlternate
            : null,
          favicon: parsed.favicon,
          appleTouchIcon: parsed.appleTouchIcon,
          androidIcon: parsed.androidIcon,
          manifestUrl: parsed.manifestUrl,
          feedUrl: parsed.feedUrl,
          mixedContentCount: parsed.mixedContentCount,
          mixedContentActive: parsed.mixedContentActive,
          mixedContentPassive: parsed.mixedContentPassive,
          metaRefresh: this.config.storeMetaRefresh ? parsed.metaRefresh : null,
          metaRefreshUrl: this.config.storeMetaRefresh ? parsed.metaRefreshUrl : null,
          jsRedirectUrl: parsed.jsRedirectUrl,
          charset,
          httpCharset,
          metaCharset,
          canonicalOutsideHead: this.config.storeCanonicals ? parsed.canonicalOutsideHead : 0,
          hreflangOutsideHead: this.config.storeHreflang ? parsed.hreflangOutsideHead : 0,
          contentLang: parsed.contentLang,
          langMismatch: parsed.langMismatch ? 1 : 0,
          soft404: parsed.soft404Signal && statusCode >= 200 && statusCode < 300 ? 1 : 0,
          jsNoindex,
          jsTitleChanged,
          jsTitle,
          minhash: parsed.minhash,
          extractionResults: parsed.extractionResults
            ? JSON.stringify(parsed.extractionResults)
            : null,
          simhash: parsed.simhash,
          contentHash: parsed.contentHash,
          titleCount: parsed.titleCount,
          imagesEmptyAlt: parsed.imagesEmptyAlt,
          emptyAnchorCount: parsed.emptyAnchorCount,
          emptyHrefCount: parsed.emptyHrefCount,
          anchorTooLongCount: parsed.anchorTooLongCount,
          genericAnchorCount: parsed.genericAnchorCount,
          targetBlankNoNoopenerCount: parsed.targetBlankNoNoopenerCount,
          microdataCount: parsed.microdataCount,
          rdfaCount: parsed.rdfaCount,
          insecureFormActionCount: parsed.insecureFormActionCount,
          missingSriCount: parsed.missingSriCount,
          titlePixelWidth: estimatePixelWidth(parsed.title ?? ''),
          metaPixelWidth: estimatePixelWidth(parsed.metaDescription ?? '', META_DESCRIPTION_FONT_PX),
          cookiesCount: cookieSummary.count,
          cookiesInsecure: cookieSummary.insecureCount,
          cookiesNoHttpOnly: cookieSummary.noHttpOnlyCount,
          cookiesNoSameSite: cookieSummary.noSameSiteCount,
          httpProtocol: await httpProtocol(),
          queryStringLength,
          keepAlive,
          renderBlockingCount: parsed.renderBlockingCount,
          analyticsTrackers:
            parsed.analyticsTrackers.length > 0
              ? JSON.stringify(parsed.analyticsTrackers)
              : null,
          formInputCount: parsed.formInputCount,
          formInputUnlabeled: parsed.formInputUnlabeledCount,
          imagesLazy: parsed.imagesLazy,
          imagesResponsive: parsed.imagesResponsive,
          pictureCount: parsed.pictureCount,
          landmarkMain: parsed.hasMain ? 1 : 0,
          skipLinkPresent: parsed.skipLinkPresent ? 1 : 0,
          ariaInvalidRoles: parsed.ariaInvalidRolesCount,
          schemaDuplicateIds: parsed.schemaDuplicateIds,
          schemaUnknownTypes: parsed.schemaUnknownTypes,
          schemaMissingRequired: parsed.schemaMissingRequired,
          schemaMissingRecommended: parsed.schemaMissingRecommended,
          schemaFindings:
            parsed.schemaFindings.length > 0 ? JSON.stringify(parsed.schemaFindings) : null,
          headingOrderViolations: parsed.headingOrderViolations,
          subresourceRequestCount: parsed.subresourceRequestCount,
          headings:
            parsed.headings.length > 0 ? JSON.stringify(parsed.headings) : null,
          serverHeader,
          jsOnlyLinksCount: this.config.storeUncrawlableLinks
            ? parsed.jsOnlyLinksCount
            : 0,
          textCodeRatio: parsed.textCodeRatio,
          fleschReadingEase: parsed.fleschReadingEase,
          fleschKincaidGrade: parsed.fleschKincaidGrade,
          gunningFogIndex: parsed.gunningFogIndex,
          sentenceCount: parsed.sentenceCount,
          complexWordCount: parsed.complexWordCount,
        },
        headers: allHeaders,
        storeBody: this.config.storeBodySnapshots
          ? {
              body,
              maxBytes:
                this.config.bodySnapshotMaxBytes > 0
                  ? this.config.bodySnapshotMaxBytes
                  : 1_048_576,
            }
          : null,
        links: foreignPage ? [] : persistedLinks,
        images: !foreignPage && this.config.storeImages ? parsed.images : [],
        socialImages: foreignPage ? [] : parsed.socialImages,
        // Whether the empty lists above mean "this page has none"
        // (storage on → the writer replaces the page's rows) or "not
        // recording" (storage off → it keeps what an earlier crawl stored).
        storeLinks:
          foreignPage ||
          storeInternalLinks ||
          storeExternalLinks ||
          this.config.storeIframes ||
          this.config.crawlInvalidLinks,
        storeImages: foreignPage || this.config.storeImages,
        // Lets a script / stylesheet / font row list the pages that embed
        // it under Inlinks.
        resources: foreignPage ? [] : parsed.resources,
        // Recorded for Outlinks / the bulk export only — never queued.
        uncrawlableLinks:
          !foreignPage && this.config.storeUncrawlableLinks ? parsed.uncrawlableLinks : [],
        storeUncrawlableLinks: foreignPage || (this.config.storeUncrawlableLinks ?? true),
        fromDepth: item.depth,
      });
      // V2 Faz 1 — Persist render artefacts inline so they finish before
      // the URL is considered done. Bug #8: previously these were
      // fire-and-forget, which let a Clear racing the crawler write
      // orphan rows into the freshly-reset DB. Awaiting here adds at
      // most 1-3 ms per URL but eliminates the race window.
      if (urlId) {
        const persistOps: Promise<unknown>[] = [];
        if (renderedHtml) {
          const cap =
            this.config.bodySnapshotMaxBytes > 0
              ? this.config.bodySnapshotMaxBytes
              : 1_048_576;
          persistOps.push(
            this.dbCall<void>('setUrlRenderedBody', [
              urlId,
              renderedHtml,
              renderMs,
              cap,
            ]),
          );
        }
        if (renderScreenshots) {
          persistOps.push(
            this.dbCall<void>('setUrlScreenshotPaths', [urlId, renderScreenshots]),
          );
        }
        if (renderLcp) {
          persistOps.push(this.dbCall<void>('setUrlLcpCandidate', [urlId, renderLcp]));
        }
        if (renderMobile) {
          persistOps.push(
            this.dbCall<void>('setUrlMobileUsability', [urlId, renderMobile]),
          );
        }
        if (renderA11y) {
          persistOps.push(this.dbCall<void>('setUrlA11y', [urlId, renderA11y]));
        }
        if (persistOps.length > 0) {
          const results = await Promise.allSettled(persistOps);
          for (const r of results) {
            if (r.status === 'rejected') {
              this.emit(
                'debug',
                `Render persistence failed for ${item.url}: ${r.reason instanceof Error ? r.reason.message : String(r.reason)}`,
              );
            }
          }
        }
      }
      // List / Sitemap ("fixed-URL") modes crawl exactly the supplied set —
      // nothing the pages point at. External links and internal subresources
      // aren't part of that set, so probing/fetching them would balloon the
      // crawl far past the sitemap (the "it keeps crawling page links / I see
      // social links" report). Outlinks are still stored as link rows for the
      // Outlinks tab; they're just not fetched as their own URL rows here.
      const fixedUrlMode =
        this.config.mode === 'list' || this.config.mode === 'sitemap';
      if (!fixedUrlMode && !foreignPage) {
        for (const link of storableLinks) {
          if (!link.isInternal && !link.followExcluded) this.enqueueExternal(link.toUrl);
        }
      }
      this.crawled++;

      // A page on another host was fetched to check the link that pointed
      // at it. Its links, assets and alternates belong to that other site:
      // queueing them is how one Instagram link became thousands of
      // Instagram pages, listed as internal.
      if (foreignPage) return;

      // Subresource crawling — fetch internal images / CSS / JS referenced by
      // this page so they appear in the Internal tab with their own status
      // code, content type, and size (Screaming Frog "Check Images/CSS/JS").
      // Done before the noindex/nofollow early-return so a page's assets are
      // crawled regardless of its own indexability. Resources are leaf nodes:
      // the non-HTML fetch path stores them without extracting further links.
      // Skipped in fixed-URL modes for the same reason as external probing.
      if (!fixedUrlMode) {
        this.enqueueResources(parsed, item.depth);
      }

      // Follow the page's links unless the page itself says nofollow —
      // from meta robots OR the X-Robots-Tag header. `noindex` alone does
      // NOT stop link following: `noindex, follow` is the standard
      // pattern for paginated archives ("don't index this list page, but
      // do crawl through to the items"), and gating on noindex here meant
      // every product/article reachable only from page 2+ was never
      // fetched and then reported as an orphan.
      if (parsed.hasNofollow || headerDirectives.nofollow) {
        return;
      }

      if (this.config.scope === 'exact-url' || item.checkOnly) {
        // exact-url / single-page mode: do not follow any links. Same for
        // a URL pulled in only to check its status (see `checkOnly`).
      } else {
        const nextDepth = item.depth + 1;
        // Every discovery route below admits its targets the same way:
        // in scope → crawled, out of scope → at most checked once (see
        // `admitTarget`).
        const enqueueTarget = (target: string | null): void => {
          if (!target || target === item.url) return;
          const admit = this.admitTarget(target);
          if (admit) this.enqueue({ url: target, depth: nextDepth, checkOnly: admit === 'check' });
        };
        // Spider → Crawl "Internal Hyperlinks / Crawl". Off leaves every
        // other discovery route (sitemaps, canonicals, pagination) intact,
        // so it audits a fixed set of pages without spidering outward.
        if (this.config.crawlInternalLinks) {
          for (const link of storableLinks) {
            const admit = this.admitTarget(link.toUrl);
            if (!admit) continue;
            // Settings → Filters "Don't follow links in": the link is kept in
            // the graph, it just doesn't lead the crawl anywhere.
            if (link.followExcluded) continue;
            // Wave 3 — nofollow follow toggle. By default nofollow links
            // are stored (when `storeNofollowLinks` is on) but never
            // recursed into. Turning the matching row on opts out of the
            // "respect nofollow" behaviour and treats them like any other
            // link for the follow decision — internal and external are
            // separate switches because sites nofollow them for opposite
            // reasons (crawl-budget shaping vs. not vouching for a third
            // party).
            if (link.rel?.includes('nofollow')) {
              const followThis = link.isInternal
                ? this.config.followNofollow
                : this.config.followExternalNofollow;
              if (!followThis) continue;
            }
            this.enqueue({ url: link.toUrl, depth: nextDepth, checkOnly: admit === 'check' });
          }
        }
        // Wave 3 — Pagination follow toggle. rel=next/prev are part of
        // the standard discovery graph; the toggle exists to debug
        // pagination-only loops without disabling all link follow.
        if (this.config.followPaginationLinks) {
          enqueueTarget(parsed.paginationNext);
          enqueueTarget(parsed.paginationPrev);
        }
        // Bölüm 29 — SPA routes discovered during JS render. The app
        // reached these itself (pushState / hash change) or links to
        // them with a hash-router href, so they are as real as any
        // `<a href>` target — they just never produced a document
        // request the crawler could see.
        if (renderSpaRoutes.length > 0) {
          for (const route of renderSpaRoutes) {
            enqueueTarget(normalizeUrl(route, item.url, this.urlRewrites));
          }
        }
        // Wave 3 — Canonical follow toggle. When on, a 200 page that
        // declares a canonical pointing to a different URL also
        // enqueues that target. Default off — most crawls treat
        // canonicals as a signal, not a navigation hint.
        if (
          this.config.followCanonicals &&
          parsed.canonicalResolved &&
          parsed.canonicalResolved !== item.url
        ) {
          // Resolved, not raw: a relative canonical passed verbatim to
          // isInScope/enqueue is not a URL and would either be dropped or
          // fetched against the wrong base.
          enqueueTarget(parsed.canonicalResolved);
        }
        // Wave 3 — JS-style redirect follow: `<meta http-equiv="refresh">`
        // content URLs and `window.location = "…"`-style statements the
        // parser could resolve statically (literal targets only).
        if (this.config.followJsRedirects) {
          enqueueTarget(parsed.metaRefreshUrl);
          enqueueTarget(parsed.jsRedirectUrl);
        }
        // Spider → Crawl rows that only add discovery. Each one enqueues a
        // declared alternate — a translated page, an AMP variant, an m-dot
        // URL — that an ordinary hyperlink often never points at, which is
        // exactly why they go uncrawled without an explicit opt-in.
        if (this.config.crawlHreflang) {
          for (const h of parsed.hreflangs) enqueueTarget(h.href);
        }
        if (this.config.crawlAmp) enqueueTarget(parsed.amphtml);
        if (this.config.crawlMobileAlternate) enqueueTarget(parsed.mobileAlternate);
      }
    } catch (err) {
      // Stop / Clear: abandon silently. No row is written, no failure
      // counter is bumped, the URL is not re-enqueued. Without this
      // gate the ~20 in-flight URLs after Stop would each land in the
      // table — and Clear's db.reset() races with their writes,
      // resurrecting "ghost" rows in a freshly-cleared table.
      if (this.stopped && controller.signal.aborted) {
        return;
      }
      // User-initiated Pause aborts every live controller. Don't treat
      // those as fetch failures — the URL hasn't been seen yet, so we
      // re-enqueue it directly (bypassing `enqueue` because the URL is
      // already in the `seen` set from the original dispatch). Without
      // this, Pause would mark `concurrency` (often 20) URLs as failed
      // and surface them as errors in the URL table. Re-enqueue lands
      // in a paused queue → resume() picks them up cleanly.
      if (this.paused && controller.signal.aborted) {
        this.queue
          .add(() => this.fetchAndProcess(item), { priority: Crawler.priorityFor(item) })
          .catch(() => undefined);
        return;
      }
      // The row below is written with no status, so the end-of-crawl drain
      // fetches it again; tracked so a recovery takes it off the count.
      this.failed++;
      this.pendingFailedUrls.add(item.url);
      // A server that answered with something unusable (a 1xx / 101 as
      // the final response, a 407, plain HTTP on the TLS port, malformed
      // HTTP, a body cut short) is still answering: that resets the
      // "stopped responding" streak instead of feeding it.
      if (gotResponse || isServerAnswerError(err)) this.noteHostAnswered(item.url);
      else this.noteHostNoResponse(item.url);
      const detail = formatFetchError(err);
      const elapsed = Date.now() - attemptStart;
      // Distinguish the seed URL (depth 0 means the user's start URL or a
      // top-level list entry) — its failure is much higher-signal because
      // the crawl can't make any progress without it.
      const isSeed = item.depth === 0 && item.url === this.config.startUrl;
      this.emit(
        isSeed ? 'error' : 'warn',
        `Fetch failed [${elapsed}ms] ${item.url}: ${detail}`,
      );
      await this.dbCall<number>('upsertUrl', [
        {
          url: item.url,
          urlMalformed: isUrlMalformed(item.url) ? 1 : 0,
          urlTrap: this.trapKind(item.url),
          isExternal: this.isForeignHost(item.url),
          // Nothing came back, so the kind comes from the URL: a failed
          // `.webp` stays an image instead of appearing among HTML pages.
          contentKind: detectContentKind(item.url, null),
          statusCode: null,
          statusText: detail,
          indexability: 'non-indexable:no-response',
          indexabilityReason: `Network error: ${detail}`,
          responseTimeMs: elapsed,
          depth: item.depth,
        },
      ]);
    } finally {
      this.inFlightFetchControllers.delete(controller);
      timeout.clear();
      respTimeTimer?.clear();
      // Politeness delay — applied per worker *after* each request so a
      // higher concurrency still honours a "one request every N ms per slot"
      // contract on top of the global RPS cap. This is the user's own
      // `crawlDelayMs` setting only; a robots.txt Crawl-delay is enforced
      // globally in `acquireRateSlot` instead, which is what the directive
      // actually means (see there).
      const politenessMs = this.config.crawlDelayMs;
      if (politenessMs > 0 && !this.stopped) {
        await sleep(politenessMs);
      }
    }
  }

  /**
   * Fetch wrapper with exponential backoff on transient failures.
   * Retries are triggered by network errors, HTTP 429, and 5xx responses —
   * 3xx/4xx (except 429) are treated as final.
   */
  /**
   * Wave 9 — Resolve the User-Agent for a given URL. Walks the
   * `perHostUserAgents` rule list in order, returning the first
   * pattern whose host matches; falls back to the global
   * `config.userAgent`. Pattern syntax:
   *   - exact host         `m.example.com`
   *   - leading wildcard   `*.example.com` matches any subdomain
   *                        (does NOT match the apex `example.com`)
   * Match is case-insensitive on the URL host.
   */
  private resolveUserAgent(url: string): string {
    const rules = this.config.perHostUserAgents ?? [];
    if (rules.length === 0) return this.config.userAgent;
    let host = '';
    try {
      host = new URL(url).hostname.toLowerCase();
    } catch {
      return this.config.userAgent;
    }
    for (const rule of rules) {
      const pat = rule.hostPattern.trim().toLowerCase();
      if (!pat) continue;
      if (pat.startsWith('*.')) {
        const suffix = pat.slice(1); // ".example.com"
        if (host.endsWith(suffix) && host.length > suffix.length) {
          return rule.userAgent;
        }
      } else if (host === pat) {
        return rule.userAgent;
      }
    }
    return this.config.userAgent;
  }

  /**
   * Per-origin Digest challenge cache. The first request to a protection
   * space still costs one 401 to learn the realm/nonce; every subsequent
   * request to the same origin reuses the cached challenge and sends the
   * `Authorization: Digest …` header proactively (no 401 round-trip),
   * incrementing the nonce-count (`nc`) each time per RFC 2617/7616.
   */
  private readonly digestChallenges = new Map<
    string,
    { challenge: DigestChallenge; nc: number }
  >();

  /**
   * True when `url` is on a host this crawl doesn't own — the same line the
   * parser draws for a link found on one of the site's own pages (the start
   * host, its registrable domain under `all-subdomains`, configured CDN
   * hosts). Such a page is a link target being checked, not part of the
   * site: its row is external and nothing it links to is discovered.
   *
   * Spider mode only. List and sitemap rows have no single start host to
   * measure against and keep their default classification.
   */
  private isForeignHost(url: string): boolean {
    if (this.config.mode === 'list' || this.config.mode === 'sitemap') return false;
    return !isSameHost(this.config.startUrl, url, {
      includeSubdomains: this.config.scope === 'all-subdomains',
      cdnHosts: this.config.cdnHosts,
    });
  }

  /**
   * How a URL found on a crawled page joins the crawl:
   * - `'follow'`: in scope; fetch it and follow its links.
   * - `'check'`: out of scope, but the matching option wants its status
   *   ("Check Links Outside of Start Folder" for the start host's other
   *   folders, "Check External Links" for everything else). Fetched once;
   *   nothing it links to is followed. Screaming Frog draws the same line,
   *   so a link to Instagram is checked, not spidered.
   * - `null`: leave it alone.
   */
  private admitTarget(url: string): 'follow' | 'check' | null {
    const { startUrl, scope } = this.config;
    if (isInScope(startUrl, url, scope)) return 'follow';
    const otherFolder = scope === 'subfolder' && isInScope(startUrl, url, 'subdomain');
    const check = otherFolder
      ? this.config.checkLinksOutsideStartFolder
      : this.config.crawlExternal;
    return check ? 'check' : null;
  }

  /**
   * The URLs this crawl's HTTP auth + custom headers belong to: what the
   * user typed (start URL, or every listed URL in List mode), captured in
   * the constructor before the start URL is resolved, plus the resolved
   * start URL when it stays on the same site. See `createCredentialGate`.
   */
  private credentialSeedUrls: string[] = [];
  private credentialIncludeSubdomains = false;
  private credentialGate: CredentialGate | null = null;

  /** May `url` receive the crawl's HTTP auth and custom headers? Every
   *  request path that can attach them asks this first. */
  private credentialsAllowed(url: string): boolean {
    this.credentialGate ??= createCredentialGate(this.credentialSeedUrls, {
      includeSubdomains: this.credentialIncludeSubdomains,
    });
    return this.credentialGate(url);
  }

  /** Widen the credential boundary with more user-named URLs. */
  private trustCredentialSeeds(urls: readonly string[]): void {
    for (const u of urls) this.credentialSeedUrls.push(u);
    this.credentialGate = null;
  }

  /** The crawl's secrets with this crawl's gate, for the post-crawl probes. */
  private scopedCredentials(): ScopedCredentials {
    return {
      customHeaders: this.config.customHeaders,
      auth: this.config.auth,
      credentialsFor: (u) => this.credentialsAllowed(u),
    };
  }

  /** Compute a proactive Digest Authorization header for `fetchUrl` from a
   *  previously-cached same-origin challenge, bumping the nonce count.
   *  Returns null when digest auth isn't configured, the origin is outside
   *  the credential boundary, or its realm hasn't been learned yet (that
   *  first request still pays one 401). */
  private digestAuthHeader(fetchUrl: string, method = 'GET'): string | null {
    if (this.config.auth.type !== 'digest' || !(this.config.auth.username ?? '')) return null;
    if (!this.credentialsAllowed(fetchUrl)) return null;
    let origin: string;
    try {
      origin = new URL(fetchUrl).origin;
    } catch {
      return null;
    }
    const entry = this.digestChallenges.get(origin);
    if (!entry) return null;
    entry.nc += 1;
    const u = new URL(fetchUrl);
    return buildDigestAuthHeader(entry.challenge, {
      method,
      uri: u.pathname + u.search,
      username: this.config.auth.username ?? '',
      password: this.config.auth.password ?? '',
      nc: entry.nc.toString(16).padStart(8, '0'),
    });
  }

  /**
   * Build request headers for a crawl fetch: defaults + auth + any
   * established session cookies. Auth and custom headers are attached only
   * inside the credential boundary — an in-scope link on another port, an
   * `http:` downgrade or an external URL crawled with `crawlExternal` gets
   * neither. A user-supplied `Cookie` header (via customHeaders) wins over
   * the session jar; `extra` (e.g. a computed Digest Authorization) is
   * applied last.
   */
  private requestHeaders(url: string, extra?: Record<string, string>): Record<string, string> {
    const trusted = this.credentialsAllowed(url);
    const headers = defaultRequestHeaders(
      this.resolveUserAgent(url),
      this.config.acceptLanguage,
      trusted ? this.config.customHeaders : {},
      trusted ? this.config.auth : undefined,
    );
    if (this.sessionJar) {
      const hasCookie = Object.keys(headers).some((k) => k.toLowerCase() === 'cookie');
      if (!hasCookie) {
        const ck = this.sessionJar.cookieHeader(url);
        if (ck) headers['cookie'] = ck;
      }
    }
    if (extra) Object.assign(headers, extra);
    return headers;
  }

  /** Capture Set-Cookie from a response into the session jar so a rotating
   *  login session stays alive. No-op when form login is off. */
  private refreshSessionJar(url: string, res: Response): void {
    if (!this.sessionJar) return;
    try {
      const setCookies =
        (res.headers as { getSetCookie?: () => string[] }).getSetCookie?.() ?? [];
      if (setCookies.length) this.sessionJar.setFromResponse(url, setCookies);
    } catch {
      /* best-effort */
    }
  }

  /**
   * Execute the form-based login sequence before the crawl starts. Steps
   * run in order over one shared cookie jar; each step can capture values
   * (CSRF tokens, etc.) from its response via CSS selectors for `{{var}}`
   * interpolation in later steps. On success the jar is installed so its
   * cookies are replayed on every crawl request. Best-effort — a failed
   * step is logged and the crawl proceeds unauthenticated.
   */
  private async runFormLogin(): Promise<void> {
    const cfg = this.config.formLogin;
    if (!cfg || !cfg.enabled) return;
    if (cfg.mode === 'browser') {
      await this.runBrowserLogin();
      return;
    }
    if (cfg.steps.length === 0) return;

    const jar = new SessionCookieJar();
    const vars: Record<string, string> = {};
    const interp = (s: string): string =>
      s.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (_m, name: string) => vars[name] ?? '');
    // The login endpoints the user typed (an SSO host, say) join the
    // crawl's credential boundary for the login only. A template whose
    // origin is a `{{var}}` placeholder never parses as a URL, so values
    // captured from a response cannot steer credentials elsewhere, and
    // neither can a post-login redirect.
    const loginGate = createCredentialGate(
      [...this.credentialSeedUrls, ...cfg.steps.map((s) => s.url)],
      { includeSubdomains: this.credentialIncludeSubdomains },
    );
    const cookieHeaderFor = (target: string): Record<string, string> => {
      const trusted = loginGate(target);
      const h = defaultRequestHeaders(
        this.config.userAgent,
        this.config.acceptLanguage,
        trusted ? this.config.customHeaders : {},
        trusted ? this.config.auth : undefined,
      );
      const ck = jar.cookieHeader(target);
      if (ck && !Object.keys(h).some((k) => k.toLowerCase() === 'cookie')) h['cookie'] = ck;
      return h;
    };

    this.setOp('crawl:login');
    for (let i = 0; i < cfg.steps.length; i++) {
      const step = cfg.steps[i]!;
      const stepUrl = interp(step.url).trim();
      if (!stepUrl) continue;
      const controller = new AbortController();
      const timer = setTimeout(
        () => controller.abort(),
        Math.max(5000, this.config.requestTimeoutMs),
      );
      try {
        const headers = cookieHeaderFor(stepUrl);
        let body: string | undefined;
        if (step.method === 'POST') {
          const form = new URLSearchParams();
          for (const f of step.fields) {
            if (f.name.trim()) form.append(f.name, interp(f.value));
          }
          body = form.toString();
          headers['content-type'] = 'application/x-www-form-urlencoded';
        }
        let current = await undiciFetch(stepUrl, {
          method: step.method,
          headers,
          body,
          redirect: 'manual',
          signal: controller.signal,
        });
        // Capture cookies, then follow up to 5 redirects manually so the
        // Set-Cookie on a post-login 30x is captured too.
        let hops = 0;
        for (;;) {
          const sc =
            (current.headers as { getSetCookie?: () => string[] }).getSetCookie?.() ?? [];
          if (sc.length) jar.setFromResponse(stepUrl, sc);
          const loc = current.headers.get('location');
          if (!loc || hops >= 5 || current.status < 300 || current.status >= 400) break;
          hops++;
          const next = new URL(loc, stepUrl).toString();
          try {
            await current.body?.cancel();
          } catch {
            /* ignore */
          }
          current = await undiciFetch(next, {
            method: 'GET',
            headers: cookieHeaderFor(next),
            redirect: 'manual',
            signal: controller.signal,
          });
        }
        if (step.captures.length) {
          const html = await current.text().catch(() => '');
          if (html) {
            const $ = cheerioLoad(html);
            for (const cap of step.captures) {
              if (!cap.name.trim() || !cap.selector.trim()) continue;
              const el = $(cap.selector).first();
              const attr = (cap.attribute ?? 'value').trim() || 'value';
              const val = attr.toLowerCase() === 'text' ? el.text() : el.attr(attr);
              if (val !== undefined && val !== null) vars[cap.name.trim()] = String(val).trim();
            }
          }
        } else {
          try {
            await current.body?.cancel();
          } catch {
            /* ignore */
          }
        }
        this.emit(
          'info',
          `Form login step ${i + 1}/${cfg.steps.length}: ${step.method} ${stepUrl} -> ${current.status}`,
        );
      } catch (err) {
        this.emit(
          'warn',
          `Form login step ${i + 1} failed (${stepUrl}): ${formatFetchError(err)} — continuing unauthenticated`,
        );
      } finally {
        clearTimeout(timer);
      }
    }

    if (jar.size > 0) {
      this.sessionJar = jar;
      this.emit('info', `Form login established ${jar.size} session cookie(s).`);
    } else {
      this.emit('warn', 'Form login produced no cookies — the crawl will run unauthenticated.');
    }
  }

  /**
   * Browser-driven login (`formLogin.mode === 'browser'`). Drives a one-shot
   * Playwright Chromium through the SPA login form, then bridges the
   * resulting session cookies into the same jar the undici crawl replays.
   * Best-effort — a failure logs a warning and the crawl proceeds
   * unauthenticated.
   */
  private async runBrowserLogin(): Promise<void> {
    const b = this.config.formLogin.browser;
    if (!b || !b.loginUrl.trim()) {
      this.emit(
        'warn',
        'Browser login enabled but no login URL configured — running unauthenticated.',
      );
      return;
    }
    this.setOp('crawl:login');
    const jr = this.config.jsRender;
    try {
      const result = await runBrowserLogin(
        {
          loginUrl: b.loginUrl,
          usernameSelector: b.usernameSelector,
          usernameValue: b.usernameValue,
          passwordSelector: b.passwordSelector,
          passwordValue: b.passwordValue,
          submitSelector: b.submitSelector,
          successSelector: b.successSelector,
          waitMs: b.waitMs,
          allowInsecureTls: b.allowInsecureTls,
        },
        {
          headless: jr?.headless ?? true,
          channel: jr?.browserChannel || undefined,
          userAgent: this.config.userAgent,
          acceptLanguage: this.config.acceptLanguage,
          viewport: jr
            ? { width: jr.viewportWidth, height: jr.viewportHeight }
            : undefined,
          timeoutMs: Math.max(5000, this.config.requestTimeoutMs),
          // Log in through the crawl's proxy too: the login must not leave
          // from the user's own IP, and some sites tie a session to the
          // address it was created from.
          proxyUrl: effectiveProxyUrl(this.resolvedProxy) || undefined,
        },
      );
      const jar = new SessionCookieJar();
      jar.setFromBrowserCookies(result.cookies);
      if (jar.size > 0) {
        this.sessionJar = jar;
        this.emit(
          'info',
          `Browser login established ${jar.size} session cookie(s) (settled at ${result.finalUrl}).`,
        );
      } else {
        this.emit(
          'warn',
          'Browser login produced no cookies — the crawl will run unauthenticated.',
        );
      }
    } catch (err) {
      this.emit(
        'warn',
        `Browser login failed: ${formatFetchError(err)} — continuing unauthenticated.`,
      );
    }
  }

  private async fetchWithRetry(
    url: string,
    signal: AbortSignal,
    deadline?: RequestDeadline,
  ): Promise<FetchedResponse> {
    // Two retry budgets: one for responses that came back retryable
    // (5xx / 429), one for requests that got no response at all (timeout,
    // reset, refused). A flaky connection and a server error are different
    // problems — "Connection Failure Retries" sizes the first separately.
    const maxAttempts = Math.max(0, this.config.retryAttempts) + 1;
    const maxConnAttempts =
      Math.max(0, this.config.connectionFailureRetries ?? this.config.retryAttempts) + 1;
    let httpTries = 0;
    let connTries = 0;
    const baseDelay = Math.max(0, this.config.retryInitialDelayMs);
    let lastError: unknown = null;
    // Backoff waits stop the request clock and end early on Stop / Pause.
    const backOff = async (ms: number): Promise<void> => {
      deadline?.pause();
      await sleepUnlessAborted(ms, signal);
    };

    for (let attempt = 0; attempt < maxAttempts + maxConnAttempts; attempt++) {
      if (this.stopped) throw lastError ?? new Error('crawler stopped');
      if (attempt > 0) {
        // A retry is a request like any other: it waits out the global
        // rate-limit cooldown and takes a dispatch slot. Retries that backed
        // off together used to fire in one burst the moment the wait ended,
        // re-tripping the limit they were waiting out.
        await this.acquireRateSlot(signal);
        if (this.stopped) throw lastError ?? new Error('crawler stopped');
        deadline?.restart();
      }
      try {
        // TTFB is the time between request dispatch and headers received.
        // `await undiciFetch(...)` resolves once the response status line +
        // headers are in — body streaming hasn't started yet — so this is
        // the right place to mark the timestamp. Per-attempt so a retry's
        // TTFB doesn't include the failed first attempt's overhead.
        const tStart = Date.now();
        // Old AJAX Crawling Scheme — when enabled, hashbang URLs are
        // fetched in their `?_escaped_fragment_=` form so a pre-rendering
        // server returns the snapshot HTML. The DB row keeps the original
        // `url`; only the network request uses the transformed address.
        const fetchUrl =
          this.config.renderingMode === 'ajax'
            ? toEscapedFragmentUrl(url)
            : url;
        // Proactive Digest — if we already learned this origin's realm on
        // an earlier URL, send the Authorization header up-front so the
        // server doesn't need to issue a 401 first.
        const proactiveDigest = this.digestAuthHeader(fetchUrl);
        let res = await undiciFetch(fetchUrl, {
          method: 'GET',
          headers: proactiveDigest
            ? this.requestHeaders(url, { authorization: proactiveDigest })
            : this.requestHeaders(url),
          redirect: 'manual',
          signal,
        });
        // HTTP Digest — a 401 carries the `WWW-Authenticate: Digest`
        // challenge (or a fresh nonce on `stale=true`); cache it per-origin,
        // recompute the Authorization header, and retry once. Only when
        // digest auth is configured with a username, and only for an origin
        // inside the credential boundary: answering a foreign server's
        // challenge hands it a hash of the password to brute-force offline.
        if (
          res.status === 401 &&
          this.config.auth.type === 'digest' &&
          (this.config.auth.username ?? '') &&
          this.credentialsAllowed(fetchUrl)
        ) {
          const challenge = parseDigestChallenge(res.headers.get('www-authenticate'));
          if (challenge) {
            try {
              await res.body?.cancel();
            } catch {
              /* ignore */
            }
            let origin: string;
            try {
              origin = new URL(fetchUrl).origin;
            } catch {
              origin = fetchUrl;
            }
            // Cache the (possibly rotated) challenge and reset its nonce
            // counter; digestAuthHeader bumps it to 1 for this retry.
            this.digestChallenges.set(origin, { challenge, nc: 0 });
            const authHeader = this.digestAuthHeader(fetchUrl);
            if (authHeader) {
              res = await undiciFetch(fetchUrl, {
                method: 'GET',
                headers: this.requestHeaders(url, { authorization: authHeader }),
                redirect: 'manual',
                signal,
              });
            }
          }
        }
        // Keep the login session alive — capture any rotated session cookies.
        this.refreshSessionJar(url, res);
        const ttfbMs = Date.now() - tStart;
        httpTries++;
        if (res.status === 429 || res.status === 503) this.rateLimitedResponses++;
        const rateLimited =
          this.config.adaptiveSpeed && (res.status === 429 || res.status === 503);
        const ownLimit = rateLimited && this.isUrlOwnLimit(url, tStart);
        const retryAfterMs = rateLimited ? parseRetryAfterMs(res.headers.get('retry-after')) : null;
        // This URL alone is limited and the server wants longer than a retry
        // would wait: asking sooner only draws another 429. It stays pending,
        // so the end-of-crawl drain asks once more.
        const giveUp = ownLimit && (retryAfterMs ?? 0) > Crawler.ADAPTIVE_MAX_COOLDOWN_MS;
        // Final attempt or non-retryable status — return as-is. We attach
        // ttfbMs as a non-enumerable property so the existing call sites
        // can read it without breaking the Response shape elsewhere.
        if (httpTries >= maxAttempts || !isRetryableStatus(res.status) || giveUp) {
          const out = res as unknown as FetchedResponse;
          out.ttfbMs = ttfbMs;
          out.ownRateLimit = ownLimit;
          return out;
        }
        // Drain body so the connection can be reused, then back off.
        try {
          await res.body?.cancel();
        } catch {
          /* ignore */
        }
        lastError = new Error(`HTTP ${res.status}`);
        // Adaptive speed: a retryable 429/503 feeds the controller so the
        // *global* dispatch rate widens for every worker, and its
        // `Retry-After` drives this URL's own backoff instead of the fixed
        // exponential curve — retrying faster than the server allows is what
        // deepens a Cloudflare penalty window. A limit on this URL alone
        // only drives its own backoff.
        const adaptiveRetryMs = retryAfterMs;
        if (rateLimited && !ownLimit) this.noteRateLimited(adaptiveRetryMs, tStart);
        this.emit(
          'warn',
          `Retry ${httpTries}/${maxAttempts - 1} for ${url}: HTTP ${res.status} after ${ttfbMs}ms${
            ownLimit ? ' (this URL only — the crawl keeps its pace)' : ''
          }`,
        );
        if (adaptiveRetryMs !== null) {
          const wait = Math.min(
            Math.max(adaptiveRetryMs, baseDelay * 2 ** attempt),
            Crawler.ADAPTIVE_MAX_COOLDOWN_MS,
          );
          if (!this.stopped) await backOff(wait);
          continue;
        }
      } catch (err) {
        lastError = err;
        const elapsedMs = Date.now() - (this.startedAt > 0 ? this.startedAt : Date.now());
        // Don't keep retrying after stop() / timeout abort — the controller
        // has already fired, so further attempts will fail immediately.
        if (signal.aborted) {
          this.emit(
            'debug',
            `Fetch aborted ${url}: ${formatFetchError(err)} (signal already triggered, no further retries)`,
          );
          throw err;
        }
        connTries++;
        if (connTries >= maxConnAttempts) {
          this.emit(
            'debug',
            `Final attempt ${connTries}/${maxConnAttempts} failed for ${url}: ${formatFetchError(err)}`,
          );
          throw err;
        }
        this.emit(
          'warn',
          `Retry ${connTries}/${maxConnAttempts - 1} for ${url}: ${formatFetchError(err)} (elapsed ${elapsedMs}ms)`,
        );
      }
      const delay = baseDelay * 2 ** attempt;
      await backOff(delay);
    }
    // Unreachable — the loop above always returns or throws — but TS wants it.
    throw lastError ?? new Error('retry loop exhausted');
  }

  /**
   * Adaptive concurrency state. We start at the user-configured ceiling
   * and shrink when the renderer's input lag spikes — typically because
   * SQLite is locked by a heavy SELECT or because the OS is paging.
   * Caller (the desktop main process) feeds lag samples via
   * `reportRendererLag()`; we adjust at most once per ADAPT_COOLDOWN_MS
   * so a single GC pause doesn't oscillate the queue.
   *
   * Targets:
   *   lag > 200 ms  → shrink concurrency by 1, floor 1
   *   lag < 30 ms   → grow concurrency by 1, ceiling = configured max
   */
  private currentConcurrency = 0;
  private lastAdaptTs = 0;
  private static readonly ADAPT_COOLDOWN_MS = 2_000;

  /**
   * Externally imposed concurrency scale, 0.1–1. Fed by the desktop
   * host from OS pressure signals — today macOS thermal state
   * (nominal 1 / fair 0.75 / serious 0.5 / critical 0.25), by design
   * open to other sources (memory pressure) later. Scales the ceiling
   * the lag-adaptive loop is allowed to reach, so the two mechanisms
   * compose instead of fighting: shrink is applied immediately
   * (Apple's guidance — react to `serious` at once, the OS is already
   * enacting countermeasures), recovery is gradual via
   * `reportRendererLag`'s +1-per-cooldown growth once the ceiling
   * lifts.
   */
  private throttleScale = 1;
  /**
   * Per-source throttle scales, so independent pressure signals compose
   * instead of overwriting each other. The effective scale is the MINIMUM
   * across sources — the tightest constraint wins. The source key is the
   * part of `reason` before the first `:` (e.g. `thermal:serious` →
   * `thermal`, `multi-session` → `multi-session`), so a source updating its
   * level (thermal fair→serious) replaces its own entry rather than piling
   * up. A scale of ≥1 removes the source (no longer constraining).
   */
  private readonly throttleScales = new Map<string, number>();

  /** Configured ceiling with the external throttle scale applied. */
  private effectiveCeiling(): number {
    const base = Math.max(1, Math.min(200, this.config.maxConcurrency));
    return Math.max(1, Math.round(base * this.throttleScale));
  }

  /** Public — the desktop main process maps thermal state + multi-session
   *  concurrency budget here. Sources compose via minimum (see field doc). */
  setThrottleScale(scale: number, reason: string): void {
    const s = Math.min(1, Math.max(0.1, scale));
    const source = reason.split(':')[0] || reason;
    if (scale >= 1) this.throttleScales.delete(source);
    else this.throttleScales.set(source, s);
    let min = 1;
    for (const v of this.throttleScales.values()) min = Math.min(min, v);
    if (min === this.throttleScale) return;
    this.throttleScale = min;
    const ceiling = this.effectiveCeiling();
    if (this.currentConcurrency === 0 || this.currentConcurrency > ceiling) {
      this.currentConcurrency = ceiling;
      this.queue.concurrency = ceiling;
    }
    // External probes get the same cut. Constructor band is 2..10;
    // under throttle we additionally allow dropping to 1 so a
    // `critical` state really does quiesce the network.
    this.externalQueue.concurrency = Math.max(1, Math.min(10, ceiling));
    this.emit(
      'info',
      `Throttle: concurrency ceiling → ${ceiling}/${Math.max(1, Math.min(200, this.config.maxConcurrency))} (${reason})`,
    );
  }

  /** Public so the desktop main process can pipe in renderer Lag reports. */
  reportRendererLag(lagMs: number): void {
    if (!this.running || this.paused) return;
    const now = Date.now();
    if (now - this.lastAdaptTs < Crawler.ADAPT_COOLDOWN_MS) return;
    const ceiling = this.effectiveCeiling();
    if (this.currentConcurrency === 0) this.currentConcurrency = ceiling;
    let next = this.currentConcurrency;
    // Floor 5 (was 1). The renderer's lag probe occasionally spikes
    // for unrelated reasons (GC, an input burst, devtools open) and
    // a 1-floor would let those one-off spikes corner the queue at
    // single-task dispatch — which on a slow remote server (avg resp
    // 1.5-2 s) cuts throughput from 10 URL/s to 0.5 URL/s and the
    // queue never recovers because the user never produces zero lag.
    // The floor never exceeds the throttled ceiling — under thermal
    // pressure the external cap wins.
    if (lagMs > 200) {
      next = Math.max(Math.min(5, ceiling), this.currentConcurrency - 1);
    } else if (lagMs < 30) {
      next = Math.min(ceiling, this.currentConcurrency + 1);
    }
    if (next !== this.currentConcurrency) {
      this.currentConcurrency = next;
      this.queue.concurrency = next;
      this.lastAdaptTs = now;
      this.emit(
        'debug',
        `adaptive concurrency → ${next} (lag ${lagMs} ms, ceiling ${ceiling})`,
      );
    }
  }

  private lastProgressEmitTs = 0;
  /** See `CrawlProgress.finishing`. */
  private finishing = false;
  /** Current operation label (see `setOp`) and its item counters. */
  private phase = 'idle';
  private phaseDone: number | undefined;
  private phaseTotal: number | undefined;
  private progressTrailingTimer: ReturnType<typeof setTimeout> | null = null;
  /** Minimum gap between two progress events. 200 ms = 5 Hz, which is
   * dense enough that the user reads the URL/s + Crawled counters as
   * "live" but sparse enough that 200 URL/s of work isn't generating
   * 200 IPC messages/sec to the renderer (which then re-renders the
   * sidebar + status bar tree at the same rate). */
  private static readonly PROGRESS_THROTTLE_MS = 200;

  private emitProgress(): void {
    const now = Date.now();
    const elapsedSinceLast = now - this.lastProgressEmitTs;
    if (elapsedSinceLast < Crawler.PROGRESS_THROTTLE_MS) {
      // Schedule a trailing emit so the final state-change still
      // surfaces. Multiple calls within the throttle window collapse
      // into the same trailing timer.
      if (this.progressTrailingTimer === null) {
        const wait = Crawler.PROGRESS_THROTTLE_MS - elapsedSinceLast;
        this.progressTrailingTimer = setTimeout(() => {
          this.progressTrailingTimer = null;
          this.emitProgressNow();
        }, wait);
      }
      return;
    }
    this.emitProgressNow();
  }

  /**
   * Emit a progress frame immediately, bypassing the 5 Hz throttle.
   *
   * Every terminal state transition (crawl finished, paused, resumed)
   * MUST use this instead of `emitProgress()`. The throttle defers a
   * too-soon call by up to 200 ms via `progressTrailingTimer`, and the
   * `'done'` event that follows is emitted synchronously — so the host
   * processes 'done' first, unbinds this crawler as the session's
   * active one, and then DROPS the trailing `running: false` frame as
   * if it came from a superseded crawler. The renderer never learns the
   * crawl ended: the UI stays pinned to "Running" and Stop/Pause become
   * no-ops because the crawler they target is already detached.
   *
   * The gap only opens when the final frame lands within 200 ms of the
   * previous one — i.e. when post-crawl passes finish almost instantly,
   * which is exactly what a re-Start on an already-complete crawl does.
   */
  private emitProgressFinal(): void {
    this.emitProgressNow();
  }

  private emitProgressNow(): void {
    this.lastProgressEmitTs = Date.now();
    if (this.progressTrailingTimer !== null) {
      clearTimeout(this.progressTrailingTimer);
      this.progressTrailingTimer = null;
    }
    const elapsedMs = Date.now() - this.startedAt;
    const urlsPerSecond = elapsedMs > 0 ? (this.crawled / elapsedMs) * 1000 : 0;
    const avgResponseTimeMs =
      this.responseSamples > 0 ? Math.round(this.totalResponseTimeMs / this.responseSamples) : 0;
    const progress: CrawlProgress = {
      discovered: Math.max(this.seen.size, this.discoveredAtEnd),
      crawled: this.crawled,
      failed: this.failed,
      pending: this.pending,
      currentDepth: 0,
      urlsPerSecond: Math.round(urlsPerSecond * 10) / 10,
      elapsedMs,
      avgResponseTimeMs,
      running: this.running,
      paused: this.paused,
      finishing: this.finishing,
      phase: this.phase,
      phaseDone: this.phaseDone,
      phaseTotal: this.phaseTotal,
      startUrl: this.config.startUrl,
      rateLimitedCount: this.rateLimitedResponses,
      throttledRps:
        this.config.adaptiveSpeed && this.adaptiveRateScale < 1
          ? Math.round(this.adaptiveBaseRps() * this.adaptiveRateScale * 10) / 10
          : null,
      pausedReason: this.paused ? this.pausedReason : null,
    };
    this.emit('progress', progress);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** A response from `fetchWithRetry`, with what the retry loop learned. */
type FetchedResponse = Response & {
  /** Time to headers of the answering attempt. */
  ttfbMs: number;
  /** A 429/503 limiting this URL alone — see `Crawler.isUrlOwnLimit`. */
  ownRateLimit: boolean;
};

/** Lower-cased host of a URL, or '' when it does not parse. */
function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

/**
 * A per-request timeout that a retry stops while it backs off and restarts
 * for its next attempt. The backoff — a `Retry-After` can ask for two
 * minutes — is not time spent on the request; counted against the timeout,
 * it aborted the controller mid-wait and the retry failed unsent.
 */
interface RequestDeadline {
  pause(): void;
  restart(): void;
}

/** Abort `controller` once `ms` pass; see {@link RequestDeadline}. */
function abortAfter(controller: AbortController, ms: number): RequestDeadline & { clear(): void } {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const clear = (): void => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  const restart = (): void => {
    clear();
    timer = setTimeout(() => controller.abort(), ms);
  };
  restart();
  return { pause: clear, restart, clear };
}

/** Sleep that ends early when `signal` aborts, so Stop / Pause cut a backoff short. */
function sleepUnlessAborted(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const done = (): void => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
  });
}

/**
 * Yield control back to the Node event loop so any queued IPC messages
 * (logs batch, progress emit, dataChanged) get a chance to dispatch
 * before the next synchronous SQL pass blocks the thread again.
 * `setImmediate` runs after I/O callbacks but before the next timers
 * phase — exactly the slot we want for "let everything else breathe".
 */
function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

/**
 * Parse a `Retry-After` header to milliseconds. Accepts the two RFC forms:
 * a delta-seconds integer (`120`) and an HTTP-date (`Wed, 21 Oct 2026 …`).
 * Returns null when absent/unparseable; a past date clamps to 0.
 */
export function parseRetryAfterMs(header: string | null): number | null {
  if (!header) return null;
  const s = header.trim();
  if (/^\d+$/.test(s)) return Number.parseInt(s, 10) * 1000;
  const when = Date.parse(s);
  if (Number.isFinite(when)) return Math.max(0, when - Date.now());
  return null;
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

function compilePatterns(
  patterns: string[],
  onInvalid: (pattern: string, error: string) => void,
): RegExp[] {
  const out: RegExp[] = [];
  for (const raw of patterns) {
    const pattern = raw.trim();
    if (!pattern) continue;
    try {
      out.push(new RegExp(pattern));
    } catch (err) {
      onInvalid(pattern, err instanceof Error ? err.message : String(err));
    }
  }
  return out;
}

function parseIntSafe(v: string | null | undefined): number | null {
  if (!v) return null;
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : null;
}

/**
 * Absolute ceiling on a single response body, applied even when the user
 * has set no limit of their own.
 *
 * `maxFileSizeBytes` defaults to 0, and 0 meant "unbounded" — which
 * disabled the very protection `readBodyCapped` was written to provide.
 * An extension-less URL with no Content-Type is typed as `html`
 * (`contentKindFor`), so something like `/download/backup` was buffered
 * whole, and at concurrency 20 that is gigabytes in flight against
 * Electron's 4 GB heap cap. `Buffer.concat` then doubles the peak.
 *
 * 64 MB is far beyond any real HTML/CSS/JS document while still bounding
 * the worst case. A user-configured limit always wins — this only fills
 * in when there isn't one.
 */
const ABSOLUTE_BODY_CAP_BYTES = 64 * 1024 * 1024;

/** The byte cap actually enforced: the user's, or the safety ceiling. */
function effectiveBodyCap(configured: number): number {
  return configured > 0 ? configured : ABSOLUTE_BODY_CAP_BYTES;
}

/**
 * Size of a response body that came without a Content-Length (chunked
 * transfer; Cloudflare serves images this way, on HEAD too), measured by
 * streaming it through and keeping none of it. Null when the stream fails
 * or runs past `capBytes`: an unknown size, never a guessed one.
 */
async function countBodyBytes(res: { body: unknown }, capBytes: number): Promise<number | null> {
  const body = res.body as ReadableStream<Uint8Array> | null;
  if (!body) return null;
  const reader = body.getReader();
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return total;
      if (!value) continue;
      total += value.byteLength;
      if (total > capBytes) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
    }
  } catch {
    return null;
  } finally {
    try {
      reader.releaseLock();
    } catch {
      /* ignore */
    }
  }
}

/** Resource kinds whose byte size feeds a check (image weight, page weight). */
const SIZED_RESOURCE_KINDS: ReadonlySet<ContentKind> = new Set<ContentKind>([
  'image',
  'css',
  'js',
  'font',
]);

/**
 * Read a fetch Response body as raw bytes with a hard byte cap. undici streams
 * the DECODED body (content-encoding already stripped), so this bounds the
 * actual memory a single page can consume. Content-Length is only advisory and
 * is absent on chunked / streaming responses — without this cap the body
 * buffers unbounded and a mislabeled multi-hundred-MB `text/html` endpoint OOMs
 * the process. Returns `{ overCap: true }` once the accumulated bytes exceed
 * `capBytes` (after cancelling the stream); otherwise the raw bytes, which the
 * caller decodes with the page's actual charset (NOT forced UTF-8).
 */
/**
 * The first `maxBytes` of a response body as UTF-8 text, the rest of the
 * stream cancelled. For pattern-matching a block page, where a partial body
 * is as good as a whole one and a large one must not be buffered. A read
 * that fails part-way returns what arrived; never throws.
 */
async function readBodyPrefix(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) return '';
  const reader = (res.body as ReadableStream<Uint8Array>).getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let done = false;
  try {
    while (total < maxBytes) {
      const next = await reader.read();
      if (next.done) {
        done = true;
        break;
      }
      if (next.value) {
        chunks.push(next.value);
        total += next.value.byteLength;
      }
    }
    if (!done) await reader.cancel().catch(() => undefined);
  } catch {
    /* keep what arrived */
  } finally {
    try {
      reader.releaseLock();
    } catch {
      /* ignore */
    }
  }
  return Buffer.concat(chunks).subarray(0, maxBytes).toString('utf8');
}

async function readBodyCapped(
  res: Response,
  capBytes: number,
): Promise<{ overCap: false; bytes: Buffer } | { overCap: true; bytes: null }> {
  const cap = effectiveBodyCap(capBytes);
  if (!res.body) {
    // No stream to meter. `arrayBuffer()` is still bounded in practice by
    // the Content-Length pre-check upstream.
    return { overCap: false, bytes: Buffer.from(await res.arrayBuffer()) };
  }
  capBytes = cap;
  const reader = (res.body as ReadableStream<Uint8Array>).getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > capBytes) {
        try {
          await reader.cancel();
        } catch {
          /* ignore */
        }
        return { overCap: true, bytes: null };
      }
      chunks.push(value);
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      /* ignore */
    }
  }
  return { overCap: false, bytes: Buffer.concat(chunks) };
}

/**
 * Detect the character encoding of an HTML/text body. undici (per the fetch
 * spec) always decodes bodies as UTF-8, which mojibakes legacy pages served as
 * ISO-8859-9 / windows-1254 (common on older Turkish sites), corrupting
 * titles, meta, word counts and duplicate fingerprints. Precedence follows the
 * HTML spec: Content-Type header charset → BOM → `<meta charset>` in the head.
 * Returns null when no signal is found (caller defaults to UTF-8).
 */
function detectCharset(bytes: Buffer, contentType: string | null): string | null {
  if (contentType) {
    const m = /charset\s*=\s*["']?\s*([^"';,\s]+)/i.exec(contentType);
    if (m && m[1]) return m[1].toLowerCase();
  }
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return 'utf-8';
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le';
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be';
  // Scan the first 2 KB as latin1 (ASCII-safe) for a <meta charset> declaration.
  const head = bytes.subarray(0, Math.min(bytes.length, 2048)).toString('latin1');
  const metaCharset = /<meta[^>]+charset\s*=\s*["']?\s*([a-z0-9_-]+)/i.exec(head);
  if (metaCharset && metaCharset[1]) return metaCharset[1].toLowerCase();
  const metaHttp = /<meta[^>]+content\s*=\s*["'][^"']*charset\s*=\s*([a-z0-9_-]+)/i.exec(head);
  if (metaHttp && metaHttp[1]) return metaHttp[1].toLowerCase();
  return null;
}

/**
 * Decode a body buffer using its detected charset. Falls back to UTF-8 when no
 * charset is declared or the label is unknown to the platform's TextDecoder
 * (Electron bundles full ICU, so legacy labels like `windows-1254` resolve).
 */
function decodeBody(bytes: Buffer, contentType: string | null): string {
  const charset = detectCharset(bytes, contentType);
  if (!charset || charset === 'utf-8' || charset === 'utf8') {
    return bytes.toString('utf8');
  }
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return bytes.toString('utf8');
  }
}

/**
 * Extract the URL of the first `rel="canonical"` entry from an RFC 8288
 * `Link:` HTTP header. Returns null when the header is absent or contains
 * no canonical entry.
 *
 * Format reminder: `<https://a/>; rel="next", <https://b/>; rel="canonical"`
 *  - entries are separated by commas, but commas inside `<…>` (URLs with
 *    encoded commas) must be ignored — we track angle-bracket depth to avoid
 *    splitting in the middle of a URL.
 *  - parameters are `;`-separated; `rel` may be quoted or bare and is
 *    case-insensitive.
 */
function parseLinkRelCanonical(linkHeader: string | null): string | null {
  if (!linkHeader) return null;
  const entries: string[] = [];
  let depth = 0;
  let cur = '';
  for (let i = 0; i < linkHeader.length; i++) {
    const ch = linkHeader[i]!;
    if (ch === '<') {
      depth++;
      cur += ch;
      continue;
    }
    if (ch === '>') {
      depth = Math.max(0, depth - 1);
      cur += ch;
      continue;
    }
    if (ch === ',' && depth === 0) {
      if (cur.trim()) entries.push(cur);
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) entries.push(cur);

  for (const entry of entries) {
    const m = entry.match(/^\s*<([^>]+)>\s*(.*)$/);
    if (!m) continue;
    const [, uri, rest] = m as unknown as [string, string, string];
    if (/(^|;)\s*rel\s*=\s*"?canonical"?\s*(;|$)/i.test(rest)) {
      const trimmed = uri.trim();
      return trimmed || null;
    }
  }
  return null;
}

/**
 * Kind of a URL whose answer is not the resource it names — an error page
 * or a redirect. `/app.js` answering 404 with the site's HTML error page is
 * a broken script, not an HTML page: classed by the Content-Type of that
 * page it sat among the Internal HTML pages and out of the JS filter. The
 * URL's asset extension (js, css, image, pdf, font) wins here; null for a
 * 2xx, for no answer at all (`detectContentKind` already goes by the
 * extension then) and for an extension that names no asset.
 */
function errorAnswerKind(url: string, statusCode: number | null): ContentKind | null {
  if (statusCode === null || (statusCode >= 200 && statusCode < 300)) return null;
  const ext = extractExtension(url);
  const kind = ext ? EXT_TO_KIND[ext] : undefined;
  return kind !== undefined && kind !== 'html' ? kind : null;
}

function detectContentKind(url: string, contentType: string | null): ContentKind {
  const ct = contentType?.toLowerCase() ?? '';
  if (ct.includes('text/html') || ct.includes('application/xhtml')) return 'html';
  if (ct.includes('text/css')) return 'css';
  if (ct.includes('javascript')) return 'js';
  if (ct.startsWith('image/')) return 'image';
  if (ct.includes('application/pdf')) return 'pdf';
  if (ct.includes('font/') || ct.includes('application/font')) return 'font';

  // Extension-driven fallback when content-type is missing or generic
  // (typical for WAF / CDN bot-block responses where the gateway never
  // surfaces the real handler's `Content-Type`):
  //   - Explicit asset extension (.css/.png/.pdf/.zip…) → its `EXT_TO_KIND`
  //     entry, or `'other'` for anything in the map's tail.
  //   - No extension at all (`/kategori/x`, `/urun/y`, dynamic CMS routes)
  //     → `'html'`, matching the Screaming Frog convention. Without this
  //     default, Cloudflare 429/403 pages on extension-less URLs end up
  //     as `'other'` and disappear from the Internal-HTML view, leaving
  //     the user with an empty table after a bot-blocked crawl.
  const ext = extractExtension(url);
  if (ext) return EXT_TO_KIND[ext] ?? 'other';
  return 'html';
}
