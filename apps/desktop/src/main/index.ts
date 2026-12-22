import {
  app,
  BrowserWindow,
  clipboard,
  ipcMain,
  dialog,
  Menu,
  Notification,
  powerMonitor,
  powerSaveBlocker,
  session,
  shell,
  Tray,
  nativeImage,
  nativeTheme,
  type DownloadItem,
  type MenuItemConstructorOptions,
  type IpcMainInvokeEvent,
  type WebContents,
} from 'electron';
import { AsyncLocalStorage } from 'node:async_hooks';
import { fileURLToPath } from 'node:url';
import {
  basename,
  dirname,
  isAbsolute,
  join,
  resolve as resolvePath,
  sep as pathSep,
} from 'node:path';
import {
  cpSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  existsSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs';
import { copyFile, mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { createHash, randomBytes } from 'node:crypto';
import { totalmem, cpus, release } from 'node:os';
import { systemAvailableMemory } from './system-memory.js';
// Lives under src/main/assets (not resources/) on purpose: electron-vite
// treats resources/ as the public dir and references it in place, which the
// packaged app doesn't ship — assets/ files get copied into out/main/chunks.
import appIcon from './assets/window-icon.png?asset';
import {
  DEFAULT_CRAWL_CONFIG,
  applyExportFilenamePattern,
  IPC,
  URL_MARK_COLORS,
  isUrlMarkColor,
  normalizeUrlNote,
  type UrlAnnotationsChangedEvent,
  type UrlMarkColor,
  type UrlMarkSetInput,
  type UrlNoteSetInput,
  type UrlNoteEditEvent,
  type ConfirmClearInput,
  type MenuEvent,
  type AssistantApprovalInput,
  type AssistantEvent,
  type AssistantSendInput,
  type AssistantSendResult,
  type McpServerConfig,
  type McpServerStatus,
  type McpToolPolicy,
  type McpToolsListResult,
  type ConfirmClearResult,
  type CrawlConfig,
  type CrawlMode,
  type CrawlProgress,
  type CrawlSummary,
  type ExportCsvInput,
  type ExportCsvResult,
  type ExportJsonInput,
  type ExportJsonResult,
  type ExportXmlInput,
  type ExportXmlResult,
  type ExportBrokenLinksInput,
  type ExportBrokenLinksResult,
  type ExportImagesInput,
  type ExportImagesResult,
  type ExportTabularInput,
  type ExportTabularResult,
  type ExportGridInput,
  type ExportGridResult,
  type DataDeleteByDomainInput,
  type DataDeleteByDomainResult,
  type CrashRecoveryResumeResult,
  type CrashRecoveryStatus,
  type ExportHtmlReportInput,
  type ExportIssuesInput,
  type ExportIssuesResult,
  type IssueUrlSample,
  type ExportHtmlReportResult,
  type BulkExportResult,
  type UrlCategory,
  type CompareLoadInput,
  type CompareLoadResult,
  type GraphSnapshotInput,
  type GraphSnapshotResult,
  type CrawlPathInput,
  type CrawlPathResult,
  type AnchorTextRow,
  type RobotsTestInput,
  type SitemapValidateInput,
  type SitemapValidateResult,
  type UrlRewritePreviewInput,
  type UrlRewritePreviewResult,
  type CustomExtractionRule,
  type ExtractionPreviewInput,
  type ExtractionPreviewResult,
  type ExtractionRulesExportResult,
  type ExtractionRulesImportResult,
  type TopUrlsInput,
  type ExportPdfReportInput,
  type ExportPdfReportResult,
  type ExportSeoAuditResult,
  type ReportBranding,
  type ScheduleAfterCrawl,
  type PagesOverLinkLimitInput,
  type TopUrlsRow,
  type ExternalDomainHealthRow,
  type AnalyticsCoverageRow,
  type LinkPositionRow,
  type ImageWeightRow,
  type BucketHistogramRow,
  type ServerHeaderRow,
  type TopWordsInput,
  type TopWordsRow,
  type WordCountPerDirectoryInput,
  type WordCountPerDirectoryRow,
  type SitemapOrphanRow,
  type OrphanCrossSourceRow,
  type SettingsExportInput,
  type SettingsExportResult,
  type SettingsImportResult,
  type ScheduleEntry,
  type ScheduleSpec,
  type ScheduleRunNowResult,
  type PagesPerDirectoryInput,
  type ImagesQueryInput,
  type ImagesQueryResult,
  type BrokenLinksQueryInput,
  type BrokenLinksQueryResult,
  type OverviewCounts,
  type SitemapGenerateInput,
  type SitemapGenerateResult,
  type UrlBulkContextMenuInput,
  type UrlGridContextMenuInput,
  type UrlGridCopyEvent,
  type UrlContextMenuInput,
  type UrlDetail,
  type UrlDetailInput,
  type UrlSourceInput,
  type UrlSourceResult,
  type UrlPageImagesInput,
  type UrlPageImagesResult,
  type UrlCertInfoInput,
  type UrlCertInfoResult,
  type UrlsQueryInput,
  type UrlsQueryResult,
  type PagespeedQueryInput,
  type PagespeedQueryResult,
  type PagespeedRunInput,
  type PagespeedRunResult,
  type PagespeedStrategy,
  type CruxQueryInput,
  type CruxQueryResult,
  type CruxRunInput,
  type CruxRunResult,
  type CruxFormFactor,
  type SpellingQueryInput,
  type SpellingQueryResult,
  type SpellingLanguageOption,
  type SpellingRunInput,
  type SpellingRunResult,
  type SpellingMatchesResult,
  type SpellingLevel,
  type RecentProject,
  type ProjectOpenProgress,
  type GoogleAuthState,
  type GoogleAuthResult,
  type GscListSitesResult,
  type GscFetchInput,
  type GscFetchResult,
  type GscFetchMeta,
  type GscQueryInput,
  type GscQueryResult,
  type GscCrawlNewUrlsResult,
  type GscIntegrationSettings,
  type Ga4IntegrationSettings,
  type GoogleAccount,
  defaultGscSettings,
  defaultGa4Settings,
  type Ga4ListPropertiesResult,
  type Ga4FetchInput,
  type Ga4FetchResult,
  type Ga4FetchMeta,
  type Ga4QueryInput,
  type Ga4QueryResult,
  type MetricaIntegrationSettings,
  defaultMetricaSettings,
  type MetricaListCountersResult,
  type MetricaFetchInput,
  type MetricaFetchResult,
  type MetricaFetchMeta,
  type MetricaQueryInput,
  type MetricaQueryResult,
  type MetricaProgress,
  type MetricaNotice,
  type MetricaErrorCode,
  type AiRunInput,
  type AiRunResult,
  type AiQueryInput,
  type AiQueryResult,
  type AiModelsResult,
  type AiProvider,
  type AiSettingsState,
  aiModelOffered,
  type PreviousCrawlComparison,
  WEBHOOK_FORMATS,
  type WebhookFormat,
  type WebhookTestResult,
  type SeoRunInput,
  type SeoRunResult,
  type SeoQueryInput,
  type SeoQueryResult,
  type GscInspectRunInput,
  type GscInspectRunResult,
  type ExportSheetsInput,
  type ExportSheetsResult,
  type ExportBigqueryInput,
  type ExportBigqueryResult,
  type GscInspectionResult,
  type UrlAnalyticsDetail,
  type LogAnalyzeInput,
  type LogAnalyzeResult,
  type LogOverview,
  type LogUrlStatsInput,
  type LogUrlStatsResult,
  type LogBotRow,
  type LogStatusRow,
  type LogTrendRow,
  type LogCrawlBudgetRow,
  type LogDiscoveryRow,
  type LogSeedDiscoveryResult,
  type LogIngestInput,
  type LogImportSummary,
  type LogExportInput,
  type LogExportResult,
  type LogThreatsInput,
  type LogThreatsResult,
  type LogThreatSummary,
  type LogThreatIpRow,
  type LogEntry,
  type BrowserInstallState,
  type McpStartCrawlInput,
  type McpStartCrawlResult,
  type BridgeErrorBody,
  type BridgeErrorCode,
  type BridgeProgressResult,
  type BridgeCapabilities,
  type BridgeDatabases,
  type BridgeSessionInfo,
  type BridgeSessionCreateInput,
  type BridgeSessionCreateResult,
  type BridgeSessionCloseInput,
  type BridgeSessionCloseResult,
  type BridgeSessionSaveInput,
  type BridgeSessionSaveResult,
  BRIDGE_PROTOCOL_VERSION,
  BRIDGE_FEATURES,
  PRIMARY_SESSION_ID,
  normalizeUiTheme,
  UI_THEME_BACKGROUND,
  type UiTheme,
  normalizeAutoSaveEveryUrls,
  type SystemInfo,
} from '@freecrawl/shared-types';
import {
  setupPlaywrightBrowsersPath,
  chromiumInstalled,
  installChromiumBrowsers,
  installInProgress,
  abortChromiumInstall,
} from './playwright-setup.js';
import {
  detectProjectFormat,
  packProject,
  resolveUrlCategory,
  unpackProject,
} from '@freecrawl/db';
import {
  BrowserPool,
  PlaywrightBrowserMissingError,
  MOBILE_USER_AGENT,
  MOBILE_VIEWPORT,
  MOBILE_DEVICE_SCALE_FACTOR,
  configuredProxyUrl,
  effectiveProxyUrl,
  Crawler,
  renderUrl,
  auditMobileUsability,
  exportUrlsToCsv,
  exportBrokenLinksToCsv,
  exportImagesToCsv,
  exportUrlsToJson,
  exportUrlsToXml,
  exportTabular,
  type DatasetExportContext,
  exportGrid,
  exportSitemap,
  exportHtmlReport,
  renderHtmlReport,
  htmlReportIssueCategories,
  issueSampleLimit,
  DEFAULT_MAX_URLS_PER_ISSUE,
  type HtmlReportData,
  exportIssues,
  runSeoAuditExport,
  postWebhookMessage,
  resolveWebhookFormat,
  buildScheduledCrawlNotice,
  type WebhookCounts,
  redactUrlSecrets,
  ensureHeapHeadroom,
  compareCrawls,
  testUrlAgainstRobots,
  validateRobotsTxt,
  aggregateTopWords,
  createTopWordsAggregator,
  fetchSitemaps,
  validateSitemap,
  normalizeUrl,
  compileUrlRegexRewrites,
  previewExtractionRules,
  runBulkExport,
  writeCrawlChangesCsvs,
  analyzeLogFile,
  buildLogExportXlsx,
  buildLogExportCsv,
  extractProseText,
  htmlToMarkdown,
  type LogAnalysisResult,
  type LogExportTables,
} from '@freecrawl/core';
import { fetch as undiciFetch } from 'undici';
import { apiFetch } from './api-fetch.js';
import {
  applyConfigSecrets,
  configForAgent,
  keepStoredSecrets,
  redactConfigSecrets,
  splitConfigSecrets,
} from './config-secrets.js';
import {
  assertRunnableConfig,
  coerceAgentConfig,
  coerceAgentOverrides,
  dropMistypedFields,
  startUrlProblem,
} from './agent-config-input.js';
import { ProjectDb, EXPENSIVE_ISSUE_DEFINITIONS } from '@freecrawl/db';
import { buildAppMenu, PRODUCT_NAME } from './menu.js';
import { markSwatch } from './mark-swatch.js';
import {
  L,
  getMenuLabels,
  isMenuLang,
  setMenuLangProvider,
  type MenuLabels,
  type MenuLang,
} from './menu-i18n.js';

/** The menu label naming each row mark colour. */
const MARK_COLOR_LABEL: Record<UrlMarkColor, keyof MenuLabels> = {
  red: 'markRed',
  orange: 'markOrange',
  yellow: 'markYellow',
  green: 'markGreen',
  blue: 'markBlue',
  purple: 'markPurple',
  gray: 'markGray',
};
import { pickUiLanguage } from '@freecrawl/shared-types';
import {
  getState as getIntegrationsState,
  setCredentials as setIntegrationCredentials,
  clearCredentials as clearIntegrationCredentials,
  resolveCredentials,
  encryptString,
  decryptString,
} from './credentials.js';
import { runPagespeedBatch, type PagespeedBatchItem } from './pagespeed.js';
import { runCruxBatch, type CruxBatchItem } from './crux.js';
import {
  runSpellingBatch,
  fetchSupportedLanguages,
  clearSupportedLanguagesCache,
  PUBLIC_LT_ENDPOINT,
  type SpellingCheckOptions,
} from './languagetool.js';
import { warmLanguageDetector } from './language-detect.js';
import { warmLocalDictionary } from './local-spell.js';
import {
  startAuth,
  getAuthState,
  revokeAuth,
  listAccounts,
  resolveAccountId,
} from './google-oauth.js';
import {
  listSites,
  querySearchAnalytics,
  inspectUrl,
  resolveGscDateRange,
  buildGscQueryOptions,
} from './gsc.js';
import { exportCategoryToSheets } from './sheets-export.js';
import { exportCategoryToBigQuery } from './bigquery-export.js';
import { listProperties as ga4ListProperties, runReport as ga4RunReport } from './ga4.js';
import {
  listCounters as metricaListCounters,
  fetchPageMetrics as metricaFetchPageMetrics,
  MetricaCancelledError,
  MetricaError,
} from './metrica.js';
import { runAiBatch, type AiBatchItem } from './ai-batch.js';
import {
  resolveModel,
  defaultConcurrency,
  listProviderModels,
  DEFAULT_MODELS as AI_DEFAULT_MODELS,
} from './ai-providers.js';
import {
  AI_PROVIDERS,
  aiUsage,
  allAiProviderSettings,
  configureAiPrefsStore,
  flushAiUsage,
  resetAiUsage,
  setAiProviderSettings,
} from './ai-settings.js';
import { runSeoBatch } from './seo-batch.js';
import * as mcpClient from './mcp-client.js';
import {
  builtinToolInfos,
  cancelAssistant,
  resolveApproval,
  runAssistantTurn,
} from './assistant.js';
import * as logger from './logger.js';
import {
  dbReaderPool,
  callReaderOrFallback,
  setReaderPoolResolver,
  DbReaderPool,
} from './db-reader-pool.js';
import {
  callWriterOrFallback,
  dbWriterPool,
  DbWriterPool,
  setWriterPoolResolver,
  WriterUnavailableError,
} from './db-writer-pool.js';
import { upgradeProjectOffThread } from './project-upgrade.js';
import { openCompareSource, NotAProjectError, type CompareSource } from './compare-source.js';
import { recentProjectKey } from './recent-project-key.js';
import { freezeWatchdog } from './freeze-watchdog.js';
import { parserPool, ParserTimeoutError } from './parser-pool.js';
import { parseHtml as inlineParseHtml } from '@freecrawl/core';
import {
  BridgeRequestError,
  refreshMcpDiscovery,
  startMcpBridge,
  stopMcpBridge,
  type BridgeRequestContext,
  type BridgeResult,
} from './mcp-bridge.js';
import {
  SessionRegistry,
  computeGlobalThrottleScale,
} from './agent-session-registry.js';
import {
  claimIfDue,
  claimNow,
  getSchedule,
  recordFireResult,
  setSchedule,
  type SchedulerStore,
} from './scheduler.js';
import type { ProjectDb as ProjectDbType } from '@freecrawl/db';

const __dirname = dirname(fileURLToPath(import.meta.url));

let mainWindow: BrowserWindow | null = null;
/** Per-project-window Logs popups, keyed by the OWNING project window's
 *  `webContents.id`. Each shows only its owner's crawler activity (plus
 *  app-global infra logs) so two windows' crawls never mix in one view. */
const logsWindows = new Map<number, BrowserWindow>();
/** Standalone Visualization popup — single-instance, native window. */
let visualizationWindow: BrowserWindow | null = null;
/** V2 Faz 2 — standalone Log File Analyzer popup, single-instance. */
let logAnalyzerWindow: BrowserWindow | null = null;
// Multi-window Stage 1: per-project state (db, crawler, browser pool,
// project path, storage mode, last config, latest progress, recovery
// checkpoint) now lives on `ProjectSession` below. Code reaches it via
// `currentSession().X`. Stage 1 keeps a single `defaultSession` so
// behaviour is identical to before; Stage 2 will key sessions by window
// (via AsyncLocalStorage) so each window drives its own project + crawl.

/**
 * V2 Faz 0.5 Increment 5 — live snapshot of each slow batch-fetch run
 * (PageSpeed / CrUX / Spelling / AI / SEO), polled by the MCP
 * `get_fetch_progress` tool. The shared run-job helpers update these whether
 * the run was triggered from the renderer or the MCP bridge, so an agent can
 * watch a user-started run too. The renderer keeps consuming its own
 * `*Progress` IPC events — this snapshot is purely the MCP poll surface.
 */
interface FetchRunSnapshot {
  running: boolean;
  done: number;
  total: number;
  completed: number;
  failed: number;
  currentUrl: string | null;
  cancelled: boolean;
  startedAt: string | null;
  finishedAt: string | null;
  /** Provider id for ai/seo runs; null for pagespeed. */
  provider: string | null;
  /** Set when the run threw before finishing. */
  error: string | null;
  /** Kind-specific progress note: for Metrica, the current report and the
   *  raw rows it has returned so far. Null for the URL-batch kinds. */
  detail: string | null;
}
function idleFetchSnapshot(): FetchRunSnapshot {
  return {
    running: false,
    done: 0,
    total: 0,
    completed: 0,
    failed: 0,
    currentUrl: null,
    cancelled: false,
    startedAt: null,
    finishedAt: null,
    provider: null,
    error: null,
    detail: null,
  };
}

/** One enrichment op's per-window run state: whether a batch is in flight,
 *  the cooperative cancel flag, and the MCP poll snapshot. Formerly six sets
 *  of process-global module vars — which let one window's run block or cancel
 *  another window's. Now a field on ProjectSession so each window runs and
 *  cancels its enrichment jobs independently; the MCP surface reads the
 *  primary session's slots (it is primary-bound via `runInPrimarySession`). */
interface FetchRunSlot {
  active: boolean;
  cancelRequested: boolean;
  snapshot: FetchRunSnapshot;
}
function newFetchRunSlot(): FetchRunSlot {
  return {
    active: false,
    cancelRequested: false,
    snapshot: idleFetchSnapshot(),
  };
}

class ProjectSession {
  /** Owning renderer window (null for the default/headless session). */
  window: BrowserWindow | null = null;
  /**
   * What kind of session this is (Issue #12). `primary` = the desktop
   * window's project; `window` = a secondary project window; `headless` =
   * a window-less session an MCP agent drives over the bridge. Guards
   * throughout key on `headless` so an agent's crawl never touches the
   * desktop window's title / recents / dialogs / visualization panes. */
  kind: 'primary' | 'window' | 'headless' = 'window';
  /** Short human label for logs + the Agents UI (e.g. `agent-3`). */
  label = '';
  /** Bridge session id when this session is exposed to MCP (headless), else
   *  null. The primary session is addressed by the well-known `primary` id
   *  instead of this field. */
  bridgeSessionId: string | null = null;
  /** MCP client that created a headless session (for ownership + the UI). */
  ownerClientId: string | null = null;
  /** Epoch ms the session was created / last serviced a bridge call — drives
   *  the idle-session reaper (Faz 4) and the Agents list ordering. */
  createdAt = 0;
  lastUsedAt = 0;
  db: ProjectDb | null = null;
  activeCrawler: Crawler | null = null;
  activeBrowserPool: BrowserPool | null = null;
  /**
   * The `.seoproject` document this session is bound to; '' means the
   * work has never been saved (scratch). Since projects became
   * compressed containers this is NOT the database being written to —
   * that is `scratchPath`, a working copy in userData. Keeping the
   * distinction means the user's file stays a single opaque archive
   * instead of a live SQLite database trailing `-wal`/`-shm` sidecars.
   */
  currentProjectPath = '';
  /**
   * Working-copy contents differ from the saved archive. Drives the
   * title-bar dot and the save prompt on close.
   */
  dirty = false;
  storageModeActive: 'disk' | 'ram' = 'disk';
  lastCrawlConfig: CrawlConfig | null = null;
  latestProgress: CrawlProgress | null = null;
  /** Why the latest crawl failed, for an agent polling it; null otherwise. */
  latestCrawlError: string | null = null;
  /**
   * Lease id of this session's live crawl (Issue #12). Set when the MCP
   * bridge acquires the crawl slot, cleared on the crawl's terminal event.
   * Lets the bridge report ownership and release the exact lease it took —
   * a superseded crawler's stale release then no-ops. Null when no
   * MCP-arbitrated crawl is running. */
  currentCrawlId: string | null = null;
  pendingRecoveryCheckpoint: { url: string; depth: number; seedUrl: string }[] =
    [];
  /** True from the moment the scheduler launches this session's crawl until
   *  its done/error event, so the handlers can record the schedule outcome.
   *  Per-session so concurrent scheduled crawls in different windows don't
   *  clobber each other's flag. */
  crawlerStartedByScheduler = false;
  /** Crawled count at the last batch auto-save (Settings ▸ Storage). Reset
   *  when a new crawl's counter comes in below it. */
  autoSaveMark = 0;
  /** A batch auto-save is mid-flight; the next threshold waits for it. */
  autoSaveInFlight = false;
  /** Progress of the project open in flight, null when none — pulled by a
   *  renderer that mounts after the open began (cold-start file open). */
  openProgress: ProjectOpenProgress | null = null;
  /** Tail of this session's opens. A second Open issued while the first is
   *  still upgrading waits for it, rather than racing it to the pool swap
   *  and possibly finishing first (leaving the older choice on screen). */
  openQueue: Promise<void> = Promise.resolve();
  readonly readerPool: DbReaderPool;
  readonly writerPool: DbWriterPool;
  /**
   * Second write-capable worker with its own SQLite connection, for the
   * long passes that must not sit in front of the crawl's per-URL
   * writes: the issue materialiser (mid-crawl and post-crawl) and the
   * `VACUUM INTO` behind Save. SQLite serialises the two writers at the
   * lock, and both passes are built to hold it only briefly (the
   * materialiser reads first and writes in small batches), so the crawl
   * writer waits well under its `busy_timeout`. Not initialised in
   * RAM-only mode, like the other pools.
   */
  readonly maintenancePool: DbWriterPool;
  /**
   * Last overview aggregate and the `ProjectDb.dataSignature()` it was
   * computed against. The sidebar polls every 3 s (crawling) / 30 s
   * (idle); when nothing has been committed since, the poll is answered
   * from here instead of re-running a 130-counter scan.
   */
  overviewCache: { sig: string; value: OverviewCounts } | null = null;
  /** In-flight overview aggregate — concurrent polls share it. */
  overviewInFlight: Promise<OverviewCounts> | null = null;
  /** True while a project snapshot is being written (window title). */
  savingSnapshot = false;
  /** On-disk scratch DB this session opens by default; resolved lazily.
   *  Repointed to a real `.seoproject` once the user opens/saves one. */
  scratchPath: string | null;
  /** The throwaway per-window scratch file created for a secondary window
   *  (`window-N.seoproject`). Recorded separately from `scratchPath` (which
   *  gets repointed on Open/Save As) so teardown can delete the throwaway
   *  even after the user opened a real project. Null for the default session,
   *  whose `default.seoproject` is intentionally persistent (crash recovery). */
  readonly ownedScratchPath: string | null;

  /** Per-window run state for the slow batch-fetch enrichment ops. Formerly
   *  process-global (`pagespeedRunActive`, `…RunSnapshot`, …), which let one
   *  window's PageSpeed/CrUX/Spelling/AI/SEO/GSC-inspect run block, cancel, or
   *  overwrite another window's. Scoped here so every window drives its own.
   *  GSC URL Inspection has no MCP poll snapshot (renderer-push only). */
  readonly fetchRuns = {
    pagespeed: newFetchRunSlot(),
    crux: newFetchRunSlot(),
    spelling: newFetchRunSlot(),
    ai: newFetchRunSlot(),
    seo: newFetchRunSlot(),
    // A Metrica pull is three paged reports, not a URL batch: done/total
    // count reports, and `abort` cancels mid-request or mid-backoff.
    metrica: { ...newFetchRunSlot(), abort: null as AbortController | null },
    gscInspect: { active: false, cancelRequested: false },
  };

  constructor(opts: {
    readerPool: DbReaderPool;
    writerPool: DbWriterPool;
    maintenancePool?: DbWriterPool;
    scratchPath?: string;
  }) {
    this.readerPool = opts.readerPool;
    this.writerPool = opts.writerPool;
    this.maintenancePool = opts.maintenancePool ?? newMaintenancePool();
    this.scratchPath = opts.scratchPath ?? null;
    this.ownedScratchPath = opts.scratchPath ?? null;
  }

  /** Lazily open (and reset) this session's DB + worker pools. */
  getDb(): ProjectDb {
    if (this.db) return this.db;
    loadPrefs();
    // RAM-only mode keeps the project in an in-memory DB (`:memory:`) with
    // the worker pools disabled — every query runs on the main-thread
    // connection (the pool-call wrappers fall back when pools aren't ready).
    // A headless (MCP agent) session is ALWAYS on disk: its whole point is
    // that the MCP server opens the same file read-only, and `:memory:`
    // can't be shared across connections.
    const ramMode = this.kind !== 'headless' && prefsCache['storageMode'] === 'ram';
    this.storageModeActive = ramMode ? 'ram' : 'disk';
    const path = this.scratchPath ?? defaultScratchPath();
    this.scratchPath = path;
    mkdirSync(dirname(path), { recursive: true });
    const database = new ProjectDb(ramMode ? ':memory:' : path);
    this.db = database;
    this.currentProjectPath = '';
    // Snapshot the previous session's crash-recovery state BEFORE reset()
    // wipes the tables, so the user can be offered a resume on app start.
    try {
      const raw = database.getMeta('lastCrawlConfig');
      if (raw) {
        const parsed = parseConfigWithEncryptedSecrets(raw);
        if (parsed) this.lastCrawlConfig = mergeCrawlConfig(parsed);
      }
    } catch {
      /* malformed JSON or missing key — recovery just won't fire */
    }
    try {
      this.pendingRecoveryCheckpoint = database.loadQueueCheckpoint();
    } catch {
      this.pendingRecoveryCheckpoint = [];
    }
    // Wiping the scratch DB is correct on a cold start, but catastrophic if
    // we somehow got here *after* teardown: at that point the session's DB
    // was closed and nulled, so any late IPC re-enters this cold-start path
    // and would erase results the user can still see on screen. Reopen
    // read-as-is instead — a post-shutdown caller never wants a fresh
    // database, and any code that reaches here then is racing the quit.
    if (shutdownComplete) {
      logger.log(
        'warn',
        'main',
        'getDb() re-entered after shutdown — reopening without reset to protect crawl data.',
      );
      return database;
    }
    database.reset();
    // The scratch database is wiped on every launch, so the PNGs the last
    // session captured into its sidecar are now unreferenced. Drop them with
    // it — otherwise the directory in userData grows forever across crawls
    // of unrelated sites. A saved project keeps its own copy (see
    // `saveProjectDocument`), so nothing the user chose to keep is at risk.
    try {
      rmSync(screenshotDirFor(path), { recursive: true, force: true });
    } catch {
      /* best-effort — a locked file just means it is cleaned next launch */
    }
    if (ramMode) {
      // Drop the on-disk scratch database this session is NOT going to
      // write. The MCP server resolves reads to `<userData>/projects/
      // default.seoproject` and has no way to know the desktop is holding
      // its project in memory — so a file left over from an earlier
      // disk-mode session made every MCP read return that crawl instead,
      // silently reporting a completely different site as if it were the
      // live one. Removing it turns a wrong answer into a clear "project
      // file does not exist". Nothing durable is lost: disk mode wipes
      // this same file on every cold start (`database.reset()` above).
      for (const suffix of ['', '-wal', '-shm']) {
        try {
          rmSync(`${path}${suffix}`, { force: true });
        } catch {
          /* locked by another instance — it will be swept next launch */
        }
      }
      logger.log(
        'info',
        'main',
        'Storage mode: RAM-only — project held in an in-memory database; worker pools disabled. Save As writes it to disk.',
      );
      freezeWatchdog.note(
        '[STORAGE] mode=ram (no worker pools — DB reads, writes and issue passes run on the main thread)',
      );
    } else {
      freezeWatchdog.note(`[STORAGE] mode=disk file=${path.split(/[\\/]/).pop() ?? path}`);
      try {
        this.readerPool.init(path, freezeWatchdog.sharedBuffer);
      } catch (err) {
        logger.log(
          'warn',
          'main',
          `db-reader pool init failed: ${err instanceof Error ? err.message : String(err)} — falling back to main-thread queries.`,
        );
      }
      try {
        this.writerPool.init(path, freezeWatchdog.sharedBuffer);
      } catch (err) {
        logger.log(
          'warn',
          'main',
          `db-writer pool init failed: ${err instanceof Error ? err.message : String(err)} — writes fall back to main thread.`,
        );
      }
      try {
        // No watchdog SAB: the shared writer slot belongs to the crawl
        // writer, and a second heartbeat there would mask a wedged one.
        this.maintenancePool.init(path, null);
      } catch (err) {
        logger.log(
          'warn',
          'main',
          `db-maintenance pool init failed: ${err instanceof Error ? err.message : String(err)} — issue passes and snapshots fall back to the writer / main thread.`,
        );
      }
    }
    this.overviewCache = null;
    this.overviewInFlight = null;
    refreshMcpDiscovery();
    return database;
  }

  /** Send an IPC message to this session's window (no-op if none/destroyed). */
  send(channel: string, ...args: unknown[]): void {
    const w = this.window;
    if (w && !w.isDestroyed()) w.webContents.send(channel, ...args);
  }

  /** Record + push where the current project open is (`ProjectOpenProgress`). */
  setOpenProgress(progress: ProjectOpenProgress): void {
    this.openProgress = progress.phase === 'done' ? null : progress;
    this.send(IPC.projectOpenProgress, progress);
  }

  /** Stable per-window tag for log entries — the owning window's
   *  `webContents.id`. Lets each project window's Logs view show only its
   *  own crawl activity. Undefined for a session with no window. */
  get logTag(): number | undefined {
    return this.window?.webContents.id;
  }

  /** Tear down a secondary window's session: stop its crawl, dispose its
   *  browser + worker pools, and close its DB. NOT for the default session
   *  (its singleton pools are torn down at app quit instead). */
  async teardown(): Promise<void> {
    try {
      this.activeCrawler?.stop();
    } catch {
      /* best-effort */
    }
    this.activeCrawler = null;
    const pool = this.activeBrowserPool;
    this.activeBrowserPool = null;
    if (pool) {
      try {
        await pool.close();
      } catch {
        /* best-effort */
      }
    }
    try {
      await this.readerPool.terminate();
    } catch {
      /* best-effort */
    }
    try {
      await this.writerPool.terminate();
    } catch {
      /* best-effort */
    }
    try {
      await this.maintenancePool.terminate();
    } catch {
      /* best-effort */
    }
    try {
      this.db?.close();
    } catch {
      /* best-effort */
    }
    this.db = null;
    // Remove this window's throwaway scratch DB (+ WAL/SHM siblings) so
    // repeated New Project Window / close cycles don't leak files under
    // userData/projects. Only the per-window scratch is deleted — never a
    // real project the user opened (that lives at a different path) nor the
    // default session's persistent scratch (ownedScratchPath is null there).
    if (this.ownedScratchPath) {
      for (const suffix of ['', '-wal', '-shm']) {
        try {
          rmSync(this.ownedScratchPath + suffix, { force: true });
        } catch {
          /* best-effort — file may never have been created (RAM mode) */
        }
      }
    }
  }
}

/** The primary window's session, backed by the process-wide pool
 *  singletons. Additional windows get their own `ProjectSession` with
 *  their own pool instances (see `createProjectWindow`). */
const defaultSession = new ProjectSession({
  readerPool: dbReaderPool,
  writerPool: dbWriterPool,
});
defaultSession.kind = 'primary';
defaultSession.label = 'Primary';

/** All live sessions keyed by their window's `webContents.id`. The
 *  default session is also registered here once its window is created. */
const sessionsByWc = new Map<number, ProjectSession>();

/**
 * Popup windows (Visualization) → the project session that opened them.
 *
 * Deliberately separate from `sessionsByWc`: several checks use
 * `sessionsByWc.has(wcId)` to mean "is this a project window", and putting
 * a popup in there would misclassify it. Without this map a popup's
 * `webContents.id` matched nothing and `sessionFor` fell through to
 * `defaultSession` — so opening Visualization from a second project window
 * graphed the PRIMARY window's project, which is usually empty.
 */
const popupSessionsByWc = new Map<number, ProjectSession>();

/** Headless MCP-agent sessions (Issue #12), keyed by bridge session id. These
 *  have no window and are addressed only over the localhost bridge. Kept
 *  separate from `sessionsByWc` (which is webContents-keyed) so the two
 *  addressing schemes never collide. */
const headlessSessions = new Map<string, ProjectSession>();

/** Normalised-path → bridge session id, so `session_create({ mode:'attach' })`
 *  reuses the session already bound to a project instead of opening a second
 *  writer against the same file. */
const sessionsByProjectPath = new Map<string, string>();

/** Case- and normalisation-insensitive absolute-path key for the
 *  path→session index. Errs toward "same file": NFC folding matters on
 *  macOS, where one name reaches the app in two Unicode spellings (see
 *  recent-project-key.ts), and a false "same" only means attaching to the
 *  open session instead of opening a second writer. */
function projectPathKey(p: string): string {
  return resolvePath(p).normalize('NFC').toLowerCase();
}

/** Propagates the calling window's session through an IPC handler's async
 *  chain so `currentSession()` resolves correctly across `await`s without
 *  threading the session through every function signature. */
const sessionStore = new AsyncLocalStorage<ProjectSession>();

/** Session that owns a given renderer, or the default session. */
function sessionFor(wc: WebContents): ProjectSession {
  return (
    sessionsByWc.get(wc.id) ?? popupSessionsByWc.get(wc.id) ?? defaultSession
  );
}

/** Resolve the session for the currently-running code path: the calling
 *  window's session when inside an IPC handler (via AsyncLocalStorage),
 *  else the default session. Crawler callbacks — which run outside any
 *  handler — capture their session explicitly instead of relying on this. */
function currentSession(): ProjectSession {
  return sessionStore.getStore() ?? defaultSession;
}

/** Window that should parent a native dialog for the current IPC call.
 *  Inside a handler this is the calling window (via ALS); from a menu/timer
 *  with no session context it falls back to the primary window. Keeps modal
 *  dialogs (Save As, Clear, Delete-domain…) attached to the window that
 *  invoked them instead of always blocking the primary window. */
function dialogParent(): BrowserWindow | null {
  return currentSession().window ?? mainWindow;
}

/** Run `fn` inside the session that owns the currently-focused window.
 *  Native menu clicks fire outside any IPC AsyncLocalStorage context, so a
 *  menu-driven action (File → Open Project / Open Recent) would otherwise
 *  resolve `currentSession()` to the primary window and open into the wrong
 *  window. Falls back to the default session when nothing is focused. */
function runInFocusedSession<T>(fn: () => T): T {
  const wc = BrowserWindow.getFocusedWindow()?.webContents;
  const sess = wc ? sessionFor(wc) : defaultSession;
  return sessionStore.run(sess, fn);
}

/** webContents.id of the project window that should own a Logs popup opened
 *  from the native menu. Resolves the focused window when it's a project
 *  window (primary or secondary); a focused popup (logs/viz) or no focus
 *  falls back to the primary window. */
function focusedOwnerWcId(): number {
  const focused = BrowserWindow.getFocusedWindow();
  const id = focused?.webContents.id;
  if (
    id !== undefined &&
    (id === mainWindow?.webContents.id || sessionsByWc.has(id))
  ) {
    return id;
  }
  return mainWindow?.webContents.id ?? id ?? 0;
}

/** Run `fn` bound to the primary window's session. The MCP bridge and the
 *  crawl scheduler are single, window-less entry points, so they always
 *  drive the primary project. Binding the session explicitly (instead of
 *  leaning on `currentSession()`'s out-of-ALS fallback) makes that intent
 *  robust and lets the pinned code use `currentSession()`/`getDb()` normally. */
function runInPrimarySession<T>(fn: () => T): T {
  return sessionStore.run(defaultSession, fn);
}

/**
 * Crawl-lease arbitration for MCP clients (Issue #12). Keyed by bridge
 * session id. In Faz 1 the only session is `primary` (the desktop window);
 * Faz 2 registers headless sessions here too. Kept module-level so the
 * crawl callbacks (which run outside any request context) can release the
 * lease on a crawl's terminal event.
 */
const sessionRegistry = new SessionRegistry();

/**
 * Resolve a bridge session id to the `ProjectSession` it targets. Faz 1
 * only knows `primary` → the desktop window's session; any other id is
 * rejected until Faz 2 introduces headless sessions. Returning null lets
 * the caller surface a `session-not-found` error.
 */
function resolveBridgeSession(sessionId: string): ProjectSession | null {
  const sess =
    sessionId === PRIMARY_SESSION_ID
      ? defaultSession
      : headlessSessions.get(sessionId) ?? null;
  if (sess) sess.lastUsedAt = Date.now();
  return sess;
}

/** Run `fn` bound to the `ProjectSession` a bridge request targets. */
function runInBridgeSession<T>(sess: ProjectSession, fn: () => T): T {
  return sessionStore.run(sess, fn);
}

/** Bridge session id a `ProjectSession` is registered under, or null when it
 *  is not exposed to MCP (Faz 1: only the primary/default session is). */
function bridgeSessionIdFor(sess: ProjectSession): string | null {
  if (sess === defaultSession) return PRIMARY_SESSION_ID;
  return sess.bridgeSessionId;
}

/**
 * Release the crawl lease this session holds, if any, and promote the next
 * queued MCP `start_crawl` waiter. Safe to call from every crawl exit path
 * (done / error / stopped / clear) — a stale crawlId no-ops in the registry.
 */
function releaseSessionLease(sess: ProjectSession): void {
  const crawlId = sess.currentCrawlId;
  if (!crawlId) return;
  sess.currentCrawlId = null;
  const sid = bridgeSessionIdFor(sess);
  if (sid) sessionRegistry.releaseCrawl(sid, crawlId);
}

/** Build a typed bridge error body. */
function makeBridgeError(
  error: BridgeErrorCode,
  message: string,
  details?: Record<string, unknown>,
): BridgeErrorBody {
  return details ? { error, message, details } : { error, message };
}

/**
 * Resolve a bridge session or return a typed error. A session id that was
 * recently reaped for idleness yields `session-expired` (410) with a "create
 * a new one" hint; a never-seen id yields `session-not-found` (404).
 */
function resolveBridgeSessionOrError(
  ctx: BridgeRequestContext,
): ProjectSession | BridgeErrorBody {
  const sess = resolveBridgeSession(ctx.sessionId);
  if (sess) return sess;
  if (expiredSessions.has(ctx.sessionId)) {
    return makeBridgeError(
      'session-expired',
      `Session '${ctx.sessionId}' was closed after being idle. Create a new one with session_create.`,
      { sessionId: ctx.sessionId },
    );
  }
  return makeBridgeError(
    'session-not-found',
    `No such session '${ctx.sessionId}': it was closed, or the app has restarted since.`,
    { sessionId: ctx.sessionId },
  );
}

/**
 * Stop / pause / resume the crawl in a bridge session, enforcing lease
 * ownership. A control call from a client that doesn't own the running crawl
 * is refused with `crawl-not-owned` unless `force` — this is what stops one
 * agent from killing another agent's (or the user's) crawl.
 */
function bridgeControlCrawl(
  ctx: BridgeRequestContext,
  opts: { force?: boolean },
  action: 'stop' | 'pause' | 'resume',
): BridgeResult<{ ok: true }> {
  const found = resolveBridgeSessionOrError(ctx);
  if ('error' in found) return found;
  const sess = found;
  if (!crawlController) return { ok: true };
  const lease = sessionRegistry.peekLease(ctx.sessionId);
  if (
    lease &&
    !opts.force &&
    !sessionRegistry.isOwner(ctx.sessionId, ctx.clientId)
  ) {
    return makeBridgeError(
      'crawl-not-owned',
      `The crawl in session '${ctx.sessionId}' (crawlId=${lease.crawlId}) is owned ` +
        `by another client. Pass force:true to control it anyway, or wait for it to finish.`,
      { sessionId: ctx.sessionId, crawlId: lease.crawlId, ownerClientId: lease.ownerClientId },
    );
  }
  runInBridgeSession(sess, () => {
    if (action === 'stop') crawlController!.stopCrawl();
    else if (action === 'pause') crawlController!.pauseCrawl();
    else crawlController!.resumeCrawl();
  });
  return { ok: true };
}

/** Whether an MCP action name is allow-listed. */
function bridgeHasAction(name: string): boolean {
  return crawlController?.actions[name] !== undefined;
}

/**
 * Run an MCP action bound to the request's session, so its DB reads/writes
 * land on that session's project (a headless agent exports its own data).
 *
 * A session that is gone is an error. It must never fall back to the desktop
 * window: an agent whose session had expired deleted rows from the user's own
 * project that way, with ids that meant other pages there.
 */
async function bridgeRunAction(
  name: string,
  input: unknown,
  ctx: BridgeRequestContext,
): Promise<unknown> {
  const action = crawlController?.actions[name];
  if (!action) throw new Error(`unknown action: ${name}`);
  const sess = resolveBridgeSessionOrError(ctx);
  if ('error' in sess) throw new BridgeRequestError(sess);
  return runInBridgeSession(sess, () => action(input));
}

/** `POST /v1/session/create` — open a headless agent session. */
async function bridgeCreateSession(
  input: BridgeSessionCreateInput,
  ctx: BridgeRequestContext,
): Promise<BridgeResult<BridgeSessionCreateResult>> {
  const mode = input.mode ?? 'scratch';
  // Only creating a NEW session counts against the cap; `attach` to an
  // existing one does not.
  const wouldCreate = mode !== 'attach';
  if (wouldCreate && headlessSessions.size >= maxHeadlessSessions()) {
    return makeBridgeError(
      'session-limit-reached',
      `The headless session limit (${maxHeadlessSessions()}) is reached. Close an idle ` +
        `session with session_close or raise "Max concurrent agent sessions" in the desktop app.`,
      { limit: maxHeadlessSessions(), open: headlessSessions.size },
    );
  }

  if (mode === 'scratch') {
    const sess = createHeadlessSession({ label: input.label, clientId: ctx.clientId });
    // Materialise the empty working DB now so the returned dbPath is real and
    // the MCP server can open it read-only immediately.
    runInBridgeSession(sess, () => sess.getDb());
    return {
      sessionId: sess.bridgeSessionId!,
      dbPath: sess.scratchPath!,
      documentPath: null,
      created: true,
      label: sess.label,
    };
  }

  // open | attach — need a valid, existing project file.
  const v = validateProjectPath(input.projectPath, { mustExist: true });
  if (!v.ok) {
    return makeBridgeError('invalid-project-path', v.message, {
      projectPath: input.projectPath ?? null,
    });
  }
  const norm = v.normalized;
  const key = projectPathKey(norm);

  // Refuse to open a second writable session against a file the desktop
  // window already has open — two writers on one archive is silent data loss.
  if (
    defaultSession.currentProjectPath &&
    projectPathKey(defaultSession.currentProjectPath) === key
  ) {
    return makeBridgeError(
      'project-locked',
      `The desktop window already has '${norm}' open. Target the primary session (omit ` +
        `the session header) or choose a different project — two writers on one file corrupt it.`,
      { sessionId: PRIMARY_SESSION_ID, projectPath: norm },
    );
  }

  const existingId = sessionsByProjectPath.get(key);
  if (existingId) {
    const existing = headlessSessions.get(existingId);
    if (existing) {
      if (mode === 'open' && input.exclusive) {
        return makeBridgeError(
          'project-locked',
          `'${norm}' is already open in session ${existingId}. Use mode:'attach' or ` +
            `exclusive:false to share it.`,
          { sessionId: existingId, projectPath: norm },
        );
      }
      // attach, or non-exclusive open → hand back the existing session.
      return {
        sessionId: existingId,
        dbPath: existing.scratchPath!,
        documentPath: existing.currentProjectPath || norm,
        created: false,
        label: existing.label,
      };
    }
    // Dangling index entry — clean it and open fresh below.
    sessionsByProjectPath.delete(key);
  }

  // Enforce the cap for the fresh-open case too (attach was exempt above).
  if (headlessSessions.size >= maxHeadlessSessions()) {
    return makeBridgeError(
      'session-limit-reached',
      `The headless session limit (${maxHeadlessSessions()}) is reached. Close an idle session first.`,
      { limit: maxHeadlessSessions(), open: headlessSessions.size },
    );
  }

  const sess = createHeadlessSession({ label: input.label, clientId: ctx.clientId });
  try {
    await runInBridgeSession(sess, async () => {
      // Init the pools against the empty scratch first, then open the document
      // (which swaps the pools onto its working copy). Opening without the
      // prior init would swap uninitialised pools.
      sess.getDb();
      await openProjectAtPath(norm);
    });
  } catch (err) {
    await destroyHeadlessSession(sess);
    return makeBridgeError(
      'internal-error',
      `Failed to open project: ${err instanceof Error ? err.message : String(err)}`,
      { projectPath: norm },
    );
  }
  sessionsByProjectPath.set(key, sess.bridgeSessionId!);
  return {
    sessionId: sess.bridgeSessionId!,
    dbPath: sess.scratchPath!,
    documentPath: sess.currentProjectPath || norm,
    created: true,
    label: sess.label,
  };
}

/** Guard: a bridge session op must target a live headless session. */
function requireHeadless(
  ctx: BridgeRequestContext,
): ProjectSession | BridgeErrorBody {
  const found = resolveBridgeSessionOrError(ctx);
  if ('error' in found) return found;
  const sess = found;
  if (sess.kind !== 'headless') {
    return makeBridgeError(
      'bad-request',
      `Session '${ctx.sessionId}' is the desktop window, not a headless agent session — ` +
        `it is managed from the app, not the bridge.`,
      { sessionId: ctx.sessionId },
    );
  }
  return sess;
}

/** `POST /v1/session/close` — save (optional) then tear down a headless session. */
async function bridgeCloseSession(
  input: BridgeSessionCloseInput,
  ctx: BridgeRequestContext,
): Promise<BridgeResult<BridgeSessionCloseResult>> {
  const found = requireHeadless(ctx);
  if ('error' in found) return found;
  const sess = found;
  let savedTo: string | undefined;
  if (input.save) {
    const target = input.savePath?.trim() || sess.currentProjectPath;
    const v = validateProjectPath(target, { mustExist: false });
    if (!v.ok) {
      return makeBridgeError('invalid-project-path', v.message, {
        savePath: input.savePath ?? sess.currentProjectPath ?? null,
      });
    }
    try {
      await runInBridgeSession(sess, () =>
        saveProjectDocument(sess, v.normalized, { rebind: true }),
      );
      savedTo = v.normalized;
    } catch (err) {
      return makeBridgeError(
        'internal-error',
        `Save before close failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  await destroyHeadlessSession(sess);
  return savedTo ? { ok: true, savedTo } : { ok: true };
}

/** `POST /v1/session/save` — persist a headless session to a `.seoproject`. */
async function bridgeSaveSession(
  input: BridgeSessionSaveInput,
  ctx: BridgeRequestContext,
): Promise<BridgeResult<BridgeSessionSaveResult>> {
  const found = requireHeadless(ctx);
  if ('error' in found) return found;
  const sess = found;
  const target = input.projectPath?.trim() || sess.currentProjectPath;
  const v = validateProjectPath(target, { mustExist: false });
  if (!v.ok) {
    return makeBridgeError('invalid-project-path', v.message, {
      projectPath: input.projectPath ?? sess.currentProjectPath ?? null,
    });
  }
  let res: { bytesWritten: number };
  try {
    res = await runInBridgeSession(sess, () =>
      saveProjectDocument(sess, v.normalized, { rebind: true }),
    );
  } catch (err) {
    return makeBridgeError(
      'internal-error',
      `Save failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  // The session now backs the saved document — refresh the path index.
  sessionsByProjectPath.set(projectPathKey(v.normalized), sess.bridgeSessionId!);
  return { filePath: v.normalized, bytesWritten: res.bytesWritten };
}

/** Notify every window that the agent-session set / crawl state changed, so
 *  the status-bar Agents indicator re-fetches. Cheap fan-out; non-project
 *  windows simply have no listener. */
function broadcastAgentsChanged(): void {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send(IPC.agentsChanged);
  }
}

/** `GET /v1/session/list` — every live session (primary + headless). */
function bridgeListSessions(): BridgeSessionInfo[] {
  const out: BridgeSessionInfo[] = [
    buildSessionInfo(defaultSession, PRIMARY_SESSION_ID),
  ];
  for (const [id, s] of headlessSessions) out.push(buildSessionInfo(s, id));
  return out;
}

/** The databases open right now, for the MCP server (`refreshMcpDiscovery`). */
function bridgeDatabases(): BridgeDatabases {
  // Before the window's first query opens the database, the saved preference
  // says which kind it will be.
  const ram = defaultSession.db
    ? defaultSession.storageModeActive === 'ram'
    : prefsCache['storageMode'] === 'ram';
  const sessions: Record<string, string> = {};
  for (const [id, s] of headlessSessions) {
    if (s.scratchPath) sessions[id] = s.scratchPath;
  }
  return { dbPath: ram ? null : (defaultSession.scratchPath ?? defaultScratchPath()), sessions };
}

// ── Global concurrency budget across all live crawls (Issue #12, Faz 4) ──

/**
 * Ceiling on the SUM of concurrency across every live crawl in this process.
 * When several agent sessions crawl at once they otherwise each open their
 * configured thread count independently and oversubscribe the machine. The
 * budget is shared out proportionally via each crawler's `setThrottleScale`
 * (the same mechanism thermal throttling uses — they compose via minimum).
 */
function globalConcurrencyBudget(): number {
  const raw = prefsCache['globalMaxConcurrency'];
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return Math.floor(raw);
  }
  const cores = cpus()?.length || 4;
  return Math.min(64, Math.max(8, cores * 8));
}

/** Every session with a live, running crawl. */
function activeCrawlSessions(): ProjectSession[] {
  return [
    defaultSession,
    ...sessionsByWc.values(),
    ...headlessSessions.values(),
  ].filter((s) => s.activeCrawler?.isRunning === true);
}

/**
 * Recompute and apply the multi-session concurrency scale. Called whenever the
 * set of live crawls changes (a crawl starts / ends, a session is destroyed).
 * With one crawl running the scale is 1 (the source is cleared), so a lone
 * agent — or the normal single-window user — is never throttled by this.
 */
function rebalanceGlobalConcurrency(): void {
  const active = activeCrawlSessions();
  const concs = active.map((s) =>
    Math.max(1, Math.min(200, s.lastCrawlConfig?.maxConcurrency ?? DEFAULT_CRAWL_CONFIG.maxConcurrency)),
  );
  const scale =
    active.length <= 1
      ? 1
      : computeGlobalThrottleScale(concs, globalConcurrencyBudget());
  for (const s of active) {
    s.activeCrawler?.setThrottleScale(scale, 'multi-session');
  }
  // The live-crawl set just changed (start / end / session teardown) — refresh
  // the status-bar Agents indicator's running/idle counts.
  broadcastAgentsChanged();
}

// ── Idle headless-session reaper (Issue #12, Faz 4) ──────────────────────

/** Recently reaped session ids, so a later call gets a precise
 *  `session-expired` (410) instead of a bare `session-not-found`. Bounded. */
const expiredSessions = new Set<string>();

function markExpired(sessionId: string): void {
  expiredSessions.add(sessionId);
  // Keep the set small — it's only for a friendlier error on the next call.
  if (expiredSessions.size > 64) {
    const first = expiredSessions.values().next().value;
    if (first !== undefined) expiredSessions.delete(first);
  }
}

let reaperTimer: NodeJS.Timeout | null = null;

/**
 * Auto-close headless sessions idle past the TTL. A session is idle when it
 * has no running crawl and hasn't serviced a bridge call within the window.
 * Its work is saved first when it has a backing document (so an agent that
 * opened a project and wandered off doesn't lose the enrichment it ran).
 */
function reapIdleSessions(): void {
  const ttl = sessionIdleTtlMs();
  const now = Date.now();
  for (const sess of [...headlessSessions.values()]) {
    if (sess.activeCrawler?.isRunning) continue;
    if (now - sess.lastUsedAt < ttl) continue;
    const id = sess.bridgeSessionId;
    const hasDoc = !!sess.currentProjectPath;
    logger.log(
      'info',
      'mcp-bridge',
      `Reaping idle headless session ${id} (${sess.label}); ${hasDoc ? 'saving first' : 'no document, discarding'}.`,
    );
    void (async () => {
      try {
        if (hasDoc) {
          await runInBridgeSession(sess, () =>
            saveProjectDocument(sess, sess.currentProjectPath, { rebind: true }),
          );
        }
      } catch (err) {
        logger.log(
          'warn',
          'mcp-bridge',
          `Idle-reap save failed for ${id}: ${err instanceof Error ? err.message : String(err)}`,
        );
      } finally {
        if (id) markExpired(id);
        await destroyHeadlessSession(sess);
      }
    })();
  }
}

function startSessionReaper(): void {
  if (reaperTimer) return;
  reaperTimer = setInterval(reapIdleSessions, 60_000);
}

function stopSessionReaper(): void {
  if (reaperTimer) {
    clearInterval(reaperTimer);
    reaperTimer = null;
  }
}

// Route every pooled read (callReaderOrFallback) to the calling window's
// reader pool. Read IPC handlers run inside the session's ALS context, so
// `currentSession()` here resolves the right window.
setReaderPoolResolver(() => currentSession().readerPool);
// Same for the writer helper — keeps `callWriterOrFallback` window-scoped so
// it can never silently write to the primary window's DB from a secondary.
setWriterPoolResolver(() => currentSession().writerPool);

/** Register an IPC handler that runs inside the calling window's session
 *  context. Every `ipcMain.handle` in this file goes through here so
 *  `getDb()` / `currentSession()` resolve per-window. */
function registerHandle(
  channel: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  listener: (event: IpcMainInvokeEvent, ...args: any[]) => any,
): void {
  ipcMain.handle(channel, (event, ...args) =>
    sessionStore.run(sessionFor(event.sender), () => listener(event, ...args)),
  );
}

/** Handle to the in-process crawl control primitives. Populated by
 * `registerIpc()` so the MCP bridge can drive Start/Stop/Pause/Resume
 * through the same code path as the renderer's IPC handlers — without
 * having to know about the closure-scoped helpers. Null before
 * `registerIpc()` runs. */
let crawlController: {
  launchCrawl: (config: CrawlConfig) => Promise<void>;
  stopCrawl: () => void;
  pauseCrawl: () => void;
  resumeCrawl: () => void;
  /** Wipe URL/links/images/headers/queue tables. Same primitive the
   *  desktop "Clear" button calls — wired here so the MCP bridge can
   *  invoke it without duplicating the writer-pool serialisation +
   *  recovery-checkpoint reset logic. */
  clearCrawl: () => Promise<void>;
  /** Generic MCP action dispatch table. Built once inside the IPC
   *  registration scope (which captures closures over getDb /
   *  mainWindow / schedulerStore / etc) and handed to the bridge's
   *  generic `/v1/action/<name>` route. Keys are short kebab-case
   *  action names matching the MCP tool's `bridgeRequest` path. */
  actions: Record<string, (input: unknown) => Promise<unknown>>;
} | null = null;

// UI preferences (column widths, panel sizes, etc.) live in a JSON file
// under userData — separate from the crawl DB so "Clear" wipes crawl data
// without losing layout.
let prefsCache: Record<string, unknown> = {};
let prefsLoaded = false;
let prefsWriteTimer: NodeJS.Timeout | null = null;

function prefsFilePath(): string {
  return join(app.getPath('userData'), 'preferences.json');
}

/** Prefs key holding the last crawl config. Its credential fields are
 *  encrypted at rest (see prefsForDisk / hydration below) so they never sit
 *  in plaintext in preferences.json. */
const CRAWL_CONFIG_PREF_KEY = 'crawl-config';

/** Build the on-disk prefs object: identical to the in-memory cache except
 *  the crawl-config's secrets are split out and encrypted. The cache itself
 *  stays plaintext so the renderer's sync `prefsGetAllSync` is unaffected. */
function prefsForDisk(): Record<string, unknown> {
  const out: Record<string, unknown> = { ...prefsCache };
  const cfg = out[CRAWL_CONFIG_PREF_KEY];
  if (cfg && typeof cfg === 'object' && !Array.isArray(cfg)) {
    const { clean, secrets } = splitConfigSecrets(cfg as CrawlConfig);
    out[CRAWL_CONFIG_PREF_KEY] =
      Object.keys(secrets).length > 0
        ? { __fcEnc: 1, config: clean, secretsEnc: encryptString(JSON.stringify(secrets)) }
        : clean;
  }
  return out;
}

/** Reverse of prefsForDisk for the crawl-config key, mutating the cache so
 *  the renderer receives a plaintext config. Tolerates the legacy bare
 *  (unencrypted) shape. */
function hydrateCrawlConfigInCache(): void {
  const cfg = prefsCache[CRAWL_CONFIG_PREF_KEY];
  if (
    cfg &&
    typeof cfg === 'object' &&
    !Array.isArray(cfg) &&
    (cfg as { __fcEnc?: number }).__fcEnc === 1
  ) {
    const env = cfg as { config: CrawlConfig; secretsEnc?: string };
    const plain = env.config;
    if (env.secretsEnc) {
      try {
        const secrets = JSON.parse(decryptString(env.secretsEnc)) as Record<string, string>;
        applyConfigSecrets(plain, secrets);
      } catch {
        /* undecryptable — keep the blanked config */
      }
    }
    prefsCache[CRAWL_CONFIG_PREF_KEY] = plain;
  }
}

function writePrefsToDisk(): void {
  writeFileSync(prefsFilePath(), JSON.stringify(prefsForDisk(), null, 2), 'utf8');
}

function loadPrefs(): void {
  if (prefsLoaded) return;
  const path = prefsFilePath();
  try {
    if (existsSync(path)) {
      const raw = readFileSync(path, 'utf8');
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        prefsCache = parsed as Record<string, unknown>;
        hydrateCrawlConfigInCache();
      }
    }
  } catch {
    // Corrupted prefs file — start fresh rather than crashing the app.
    prefsCache = {};
  }
  prefsLoaded = true;
}

function schedulePrefsWrite(): void {
  if (prefsWriteTimer) clearTimeout(prefsWriteTimer);
  prefsWriteTimer = setTimeout(() => {
    prefsWriteTimer = null;
    try {
      writePrefsToDisk();
    } catch {
      // ignore — best-effort persistence
    }
  }, 250);
}

// AI provider settings + token totals live in the prefs cache; the module
// gets a lazy get/set pair so it never imports this file.
configureAiPrefsStore({
  get: (key) => {
    loadPrefs();
    return prefsCache[key];
  },
  set: (key, value) => {
    loadPrefs();
    prefsCache[key] = value;
    schedulePrefsWrite();
  },
});

function flushPrefs(): void {
  // Token totals are counted in memory on a debounce — fold them into the
  // cache before the final write.
  if (prefsLoaded) flushAiUsage();
  if (prefsWriteTimer) {
    clearTimeout(prefsWriteTimer);
    prefsWriteTimer = null;
  }
  // Never write a cache that was never loaded — `prefsCache` is still
  // the empty default. This guards the rejected second instance: its
  // `before-quit` → `performShutdown` runs `flushPrefs`, and writing
  // `{}` here would clobber the running first instance's saved prefs.
  if (!prefsLoaded) return;
  try {
    writePrefsToDisk();
  } catch {
    // ignore
  }
}

function fireDataChanged(sess: ProjectSession = currentSession()): void {
  // Every mutation in the app funnels through here, which makes it the
  // one place that can reliably notice the working copy has diverged
  // from the saved archive. Open/save reset the flag afterwards.
  markDirty(sess);
  // Refresh the owning window (multi-window: each session's data change
  // repaints its own renderer). Callers inside an IPC handler get the
  // right session for free; crawler callbacks pass their captured session.
  sess.send(IPC.dataChanged);
  // A headless (MCP agent) session owns no window and must not repaint the
  // shared Visualization / Log Analyzer panes — those track the desktop
  // window's project, and an agent's crawl mutating them would show the
  // wrong data. Its own data changes reach MCP through the read-only DB.
  if (sess.kind === 'headless') return;
  // Mirror the event to the standalone Visualization window so its
  // Cytoscape graph repaints when a crawl finishes or rows change.
  if (visualizationWindow && !visualizationWindow.isDestroyed()) {
    visualizationWindow.webContents.send(IPC.dataChanged);
  }
  // V2 Faz 2 — keep the Log Analyzer window's crawl × log joins fresh
  // when the crawl mutates (orphan/budget reports depend on the URL set).
  if (logAnalyzerWindow && !logAnalyzerWindow.isDestroyed()) {
    logAnalyzerWindow.webContents.send(IPC.dataChanged);
  }
}

/**
 * Schedule-store adapter — bridges the scheduler module to the prefs
 * cache. `load()` always returns a fresh object reference so the
 * module's mutate-then-save flow can't leak references back into the
 * prefs cache without an explicit `save()`.
 */
const schedulerStore: SchedulerStore = {
  load() {
    const raw = prefsCache['schedules'];
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      // Shallow clone — callers mutate this map.
      return { ...(raw as Record<string, ScheduleEntry>) };
    }
    return {};
  },
  save(map) {
    prefsCache['schedules'] = map;
    schedulePrefsWrite();
  },
};

let schedulerTickTimer: NodeJS.Timeout | null = null;

/**
 * Scheduler tick — invoked every 60 s while the app is open. Evaluates
 * EVERY live window's project (the primary session plus any secondary
 * project windows) so a schedule fires in whichever window owns that
 * project. Each project is checked inside its own session context.
 */
function schedulerTick(): void {
  for (const s of [defaultSession, ...sessionsByWc.values()]) {
    sessionStore.run(s, () => schedulerTickForSession(s));
  }
}

/**
 * Evaluate one session's schedule. No-ops when:
 *   - No project is loaded
 *   - A crawl is already running (we don't preempt a manual crawl)
 *   - The schedule isn't due yet
 *   - No CrawlConfig has ever been saved (we'd have nothing to fire)
 */
function schedulerTickForSession(s: ProjectSession): void {
  if (!s.currentProjectPath) return;
  if (s.activeCrawler) return;
  const entry = claimIfDue(schedulerStore, s.currentProjectPath);
  if (!entry) return;
  const cfg = s.lastCrawlConfig;
  if (!cfg) {
    // No saved config — record a failure so the dialog surfaces the
    // condition rather than silently retrying on the next tick.
    recordFireResult(schedulerStore, s.currentProjectPath, 'failure');
    logger.log(
      'warn',
      'scheduler',
      `Schedule due for ${s.currentProjectPath} but no CrawlConfig saved yet — run a crawl manually once first.`,
    );
    return;
  }
  if (!crawlController) {
    recordFireResult(schedulerStore, s.currentProjectPath, 'failure');
    return;
  }
  logger.log(
    'info',
    'scheduler',
    `Scheduled crawl firing: ${cfg.startUrl} (cadence=${entry.spec.cadence})`,
  );
  s.crawlerStartedByScheduler = true;
  void launchScheduledCrawl(s, cfg);
}

/**
 * Keep the crawl a scheduled run is about to replace, for Auto Compare.
 * Runs on the writer worker: it copies every internal HTML row, which on a
 * large project is far too much work for the main thread.
 */
async function snapshotForCompareViaPool(s: ProjectSession): Promise<number> {
  if (!s.writerPool.isReady()) return s.getDb().snapshotForCompare();
  try {
    return await s.writerPool.call<number>('snapshotForCompare', []);
  } catch (err) {
    if (!(err instanceof WriterUnavailableError)) throw err;
    return s.getDb().snapshotForCompare();
  }
}

/** Changes since the previous crawl's snapshot, on a reader worker. */
async function compareWithPreviousViaPool(s: ProjectSession): Promise<PreviousCrawlComparison | null> {
  if (!s.readerPool.isReady()) return s.getDb().compareWithPreviousCrawl();
  return s.readerPool.call<PreviousCrawlComparison | null>('compareWithPreviousCrawl', []);
}

/**
 * Start a scheduled crawl (timed fire or Run Now). With Auto Compare on,
 * the crawl it is about to replace is snapshotted first, so the finished
 * crawl can be compared with it. A failed snapshot never blocks the crawl.
 */
async function launchScheduledCrawl(s: ProjectSession, cfg: CrawlConfig): Promise<void> {
  if (!crawlController) return;
  if (getSchedule(schedulerStore, s.currentProjectPath)?.spec.autoCompare) {
    try {
      const kept = await snapshotForCompareViaPool(s);
      logger.log('info', 'scheduler', `Auto Compare: kept ${kept} page(s) of the previous crawl`, undefined, s.logTag);
    } catch (err) {
      logger.log(
        'warn',
        'scheduler',
        `Auto Compare snapshot failed: ${err instanceof Error ? err.message : String(err)}`,
        undefined,
        s.logTag,
      );
    }
  }
  await crawlController.launchCrawl(cfg);
}

function startScheduler(): void {
  if (schedulerTickTimer) return;
  // 60 s tick is granular enough for hourly/daily/weekly cadences and
  // for the 15-min minimum custom interval. Wall-clock drift across an
  // hour-long browser session is negligible at this resolution.
  schedulerTickTimer = setInterval(schedulerTick, 60_000);
  // Fire once shortly after startup so a daily schedule whose target
  // time-of-day has already passed today doesn't wait 60 s before
  // checking. 3 s lets the renderer mount + initial DB load finish.
  setTimeout(schedulerTick, 3_000);
}

function stopScheduler(): void {
  if (schedulerTickTimer) {
    clearInterval(schedulerTickTimer);
    schedulerTickTimer = null;
  }
}

/**
 * Per-app-session set of diagnostic categories already surfaced in a
 * popup. Cleared when the user starts a fresh crawl so re-running after
 * fixing the issue can show the dialog again if it recurs.
 */
const shownDiagnosticDialogs = new Set<string>();

interface DiagnosticDialog {
  key: string;
  title: string;
  message: string;
  detail: string;
}

/**
 * Match a crawler error string against environment-issue patterns and
 * return a user-facing dialog spec, or null when the error is site-
 * specific (404 / WAF block / timeout) and shouldn't pop a modal.
 */
function categorizeDiagnostic(msg: string): DiagnosticDialog | null {
  // Note: FreeCrawl now auto-bypasses broken DNS via a 3-tier cascade
  // (OS → public DNS UDP → DNS-over-HTTPS on port 443). Users almost
  // never see these dialogs in normal operation. This dialog only fires
  // when ALL THREE tiers failed — so the diagnosis is "internet is down
  // or the antivirus / firewall is blocking every form of outbound
  // traffic", not "restart Windows DNS Client".
  if (/\bquery(A|AAAA|Soa|Srv|Mx|Txt|Ns|Cname|Any|Naptr|Ptr)\b/i.test(msg) && /ECONNREFUSED/.test(msg)) {
    return {
      key: 'dns-refused',
      title: L().diagDnsRefusedTitle,
      message: L().diagDnsRefusedMsg,
      detail: L().diagDnsRefusedDetail,
    };
  }
  if (/EDESTRUCTION/.test(msg)) {
    return {
      key: 'dns-destroyed',
      title: L().diagDnsDestroyedTitle,
      message: L().diagDnsDestroyedMsg,
      detail: L().diagDnsDestroyedDetail,
    };
  }
  if (/UNABLE_TO_GET_ISSUER_CERT_LOCALLY|SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_VERIFY_LEAF_SIGNATURE|DEPTH_ZERO_SELF_SIGNED_CERT/.test(msg)) {
    return {
      key: 'tls-inspection',
      title: L().diagTlsTitle,
      message: L().diagTlsMsg,
      detail: L().diagTlsDetail,
    };
  }
  if (/Invalid start URL/.test(msg)) {
    return {
      key: 'seed-unreachable',
      title: L().diagSeedTitle,
      message: L().diagSeedMsg,
      detail: L().diagSeedDetail,
    };
  }
  return null;
}

function diagnosticDialogPrefKey(key: string): string {
  return `skipDiag:${key}`;
}

function isDontShowAgain(key: string): boolean {
  loadPrefs();
  return prefsCache[diagnosticDialogPrefKey(key)] === true;
}

/**
 * Modal dialog with "Open Logs" / "Dismiss" actions and a "Don't show
 * again" checkbox that persists to user prefs (per-diagnostic-key, so
 * dismissing the DNS dialog doesn't suppress TLS warnings).
 */
function showDiagnosticDialog(diag: DiagnosticDialog, ownerWcId?: number): void {
  const win =
    (ownerWcId !== undefined ? sessionsByWc.get(ownerWcId)?.window : null) ??
    mainWindow;
  if (!win) return;
  void dialog
    .showMessageBox(win, {
      type: 'warning',
      title: diag.title,
      message: diag.message,
      detail: diag.detail,
      buttons: [L().btnOpenLogs, L().btnDismiss],
      defaultId: 0,
      cancelId: 1,
      checkboxLabel: L().dlgDontShowAgain,
      checkboxChecked: false,
      noLink: true,
    })
    .then((res) => {
      if (res.checkboxChecked) {
        loadPrefs();
        prefsCache[diagnosticDialogPrefKey(diag.key)] = true;
        schedulePrefsWrite();
      }
      if (res.response === 0) openLogsWindow(ownerWcId ?? focusedOwnerWcId());
    });
}

function maybeShowDiagnosticDialog(msg: string, ownerWcId?: number): void {
  const diag = categorizeDiagnostic(msg);
  if (!diag) return;
  if (shownDiagnosticDialogs.has(diag.key)) return;
  if (isDontShowAgain(diag.key)) return;
  shownDiagnosticDialogs.add(diag.key);
  showDiagnosticDialog(diag, ownerWcId);
}

/**
 * Dispatch HTML parsing to the worker pool when ready, otherwise
 * fall back to the inline parser on the main thread. This wrapper is
 * passed into every `new Crawler(...)` call so the same code path
 * gets pool acceleration in the desktop app and stays simple in
 * tests / headless contexts.
 */
async function parseHtmlViaPool(
  html: string,
  pageUrl: string,
  opts: Parameters<typeof inlineParseHtml>[2],
): Promise<ReturnType<typeof inlineParseHtml>> {
  if (!parserPool.isReady()) {
    return inlineParseHtml(html, pageUrl, opts);
  }
  try {
    return await parserPool.parse(html, pageUrl, opts);
  } catch (err) {
    if (err instanceof ParserTimeoutError) {
      // Do NOT re-parse inline. This document already pinned a worker
      // thread for a full minute; running the same synchronous cheerio
      // pass on the main thread would freeze the entire app — UI, IPC,
      // crawler scheduling — for at least as long. Reject instead: the
      // crawler records the URL as failed with this reason, the rest of
      // the crawl proceeds, and the pool has already recycled the worker.
      logger.log(
        'warn',
        'main',
        `parser-pool timed out on ${pageUrl} — recording it as failed rather than blocking the main thread.`,
      );
      throw err;
    }
    // Pool not ready or the worker crashed — the document itself is not
    // implicated, so parsing it inline is safe and keeps the crawl whole.
    logger.log(
      'warn',
      'main',
      `parser-pool dispatch failed (${
        err instanceof Error ? err.message : String(err)
      }) — using inline parseHtml as fallback.`,
    );
    return inlineParseHtml(html, pageUrl, opts);
  }
}

/**
 * Dispatch a per-URL write batch to the writer worker. Falls back to
 * the main-thread `ProjectDb` ONLY on `WriterUnavailableError` — the
 * worker's connection is dead, so the crawl never silently drops data
 * and the fallback can't collide with a live worker. Any other error
 * means the worker is alive and the write itself failed; re-running it
 * on a second connection is the double-writer bug (`database is
 * locked`) this pool exists to prevent, so it propagates instead.
 */
async function writeFetchedUrlViaPool(
  session: ProjectSession,
  payload: Parameters<ProjectDbType['writeFetchedUrl']>[0],
): Promise<{ urlId: number }> {
  if (!session.writerPool.isReady()) {
    return session.getDb().writeFetchedUrl(payload);
  }
  try {
    return await session.writerPool.call<{ urlId: number }>('writeFetchedUrl', [payload]);
  } catch (err) {
    if (!(err instanceof WriterUnavailableError)) throw err;
    logger.log(
      'warn',
      'main',
      `db-writer unavailable (${err.message}) — falling back to main-thread writeFetchedUrl.`,
    );
    return session.getDb().writeFetchedUrl(payload);
  }
}

/**
 * Run the post-crawl issue recompute on the writer worker. This pass
 * has 70+ correlated SQL subqueries against the urls table; on a
 * 5K-URL crawl it takes ~45 s, and running it on the main thread
 * freezes the renderer for that entire window (the "Not Responding"
 * dialog). Routing through the writer worker keeps main free.
 */
async function recomputeIssuesViaPool(
  session: ProjectSession,
  definitions: ReadonlyArray<readonly [string, string]>,
): Promise<void> {
  // The maintenance worker, not the crawl writer: this pass reads for
  // minutes on a big project, and on the writer thread every fetched
  // page queued behind it (writes were landing 4½ minutes late on a
  // 62k-page crawl). Its own connection lets the crawl keep writing.
  const pool = session.maintenancePool.isReady()
    ? session.maintenancePool
    : session.writerPool;
  if (!pool.isReady()) {
    return session.getDb().recomputeUrlsIssuesYielding(definitions);
  }
  try {
    await pool.call<void>('recomputeUrlsIssuesYielding', [definitions]);
  } catch (err) {
    // Fall back ONLY when the worker is gone (crashed/terminated/
    // swapped). The old any-error fallback fired on the 60 s dispatch
    // timeout while the worker was STILL running the pass — two writer
    // connections re-running the same DELETE+INSERT pipeline, which is
    // exactly the "database is locked" + torn urls_issues failure this
    // fix removes. A slow pass now simply finishes on the worker.
    if (!(err instanceof WriterUnavailableError)) throw err;
    logger.log(
      'warn',
      'main',
      `db-writer unavailable (${err.message}) — falling back to main-thread recompute.`,
    );
    await session.getDb().recomputeUrlsIssuesYielding(definitions);
  }
}

/**
 * Generic post-crawl pass dispatcher. Routes recomputeInlinks,
 * recomputeRedirectChains, recomputeHreflangAnalysis,
 * recomputeHreflangInconsistent, and recomputePaginationSequence
 * through the writer worker so the main thread stays responsive to
 * Stop/Pause clicks and IPC traffic during the post-crawl phase.
 * Without this, those five sync SQL passes combined freeze main for
 * 5–15 s on a 5K-URL crawl — exactly the window where users hit
 * Stop/Pause and "nothing happens".
 */
/**
 * Ref-counted power-save blocker held while any window's crawl runs.
 * First active crawl starts the blocker, last one to end releases it —
 * keyed by Crawler instance so double-release (e.g. stop() during
 * clearCrawlDb after the Stop IPC already fired) is a no-op. Without
 * this, macOS App Nap throttles a backgrounded crawl's timers, CPU
 * share and disk I/O, and laptop sleep kills it entirely.
 */
const crawlsHoldingPowerBlocker = new Set<Crawler>();
let crawlPowerBlockerId: number | null = null;

function acquireCrawlPowerBlocker(crawler: Crawler): void {
  if (crawlsHoldingPowerBlocker.has(crawler)) return;
  crawlsHoldingPowerBlocker.add(crawler);
  if (crawlPowerBlockerId !== null) return;
  try {
    crawlPowerBlockerId = powerSaveBlocker.start('prevent-app-suspension');
    logger.log('info', 'main', 'Power-save blocker acquired (crawl running)');
  } catch (err) {
    // Non-fatal — the crawl still runs, just without suspension immunity.
    crawlPowerBlockerId = null;
    logger.log(
      'warn',
      'main',
      `powerSaveBlocker.start failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

function releaseCrawlPowerBlocker(crawler: Crawler): void {
  if (!crawlsHoldingPowerBlocker.delete(crawler)) return;
  if (crawlsHoldingPowerBlocker.size > 0 || crawlPowerBlockerId === null) return;
  try {
    powerSaveBlocker.stop(crawlPowerBlockerId);
  } catch {
    /* already stopped — ignore */
  }
  crawlPowerBlockerId = null;
  logger.log('info', 'main', 'Power-save blocker released (no crawls running)');
}

/**
 * Thermal-adaptive crawl throttling (macOS-only — Electron emits
 * `thermal-state-change` only there). On fanless Apple Silicon
 * machines (MacBook Air) a 40-minute crawl at full concurrency drives
 * the SoC into sustained throttling; Apple's guidance is to shed CPU
 * and I/O proactively from the `fair` state onward, before the OS
 * starts enacting its own countermeasures at `serious`. The scale is
 * applied as a concurrency *ceiling* on every live crawler — the
 * crawler's lag-adaptive loop keeps operating underneath it.
 * `nominal`/`unknown` map to 1 (unsupported systems always report
 * `nominal`, so this path is a safe no-op for them).
 */
function thermalScaleFor(state: string): number {
  switch (state) {
    case 'critical':
      return 0.25;
    case 'serious':
      return 0.5;
    case 'fair':
      return 0.75;
    default:
      return 1;
  }
}

function applyThermalStateToCrawlers(state: string): void {
  const scale = thermalScaleFor(state);
  for (const s of [
    defaultSession,
    ...sessionsByWc.values(),
    ...headlessSessions.values(),
  ]) {
    s.activeCrawler?.setThrottleScale(scale, `thermal:${state}`);
  }
}

/** Seed a freshly launched crawler with the current thermal state so a
 *  crawl started on an already-hot machine begins throttled instead of
 *  waiting for the next state *change*. */
function applyCurrentThermalState(crawler: Crawler): void {
  if (process.platform !== 'darwin') return;
  try {
    const state = powerMonitor.getCurrentThermalState();
    crawler.setThrottleScale(thermalScaleFor(state), `thermal:${state}`);
  } catch {
    /* powerMonitor not ready pre-app-ready — crawls can't start then */
  }
}

/** Post-crawl passes whose peak memory scales with the whole link graph
 *  rather than with a bounded batch. If the writer worker dies partway
 *  through one of these, the most likely cause is that the pass exhausted
 *  the worker's heap — and re-running the identical work on the main thread
 *  then takes the entire app down with `FatalProcessOutOfMemory`, losing the
 *  crawl the user just paid for. Same reasoning as `HEAVY_METHODS` in
 *  db-reader-pool.ts: contain the failure instead of escalating it. */
const MEMORY_HEAVY_PASSES = new Set<string>(['recomputeLinkScore']);

/** Maintenance worker factory — see `ProjectSession.maintenancePool`. */
function newMaintenancePool(): DbWriterPool {
  return new DbWriterPool({
    label: 'db-maintenance',
    // Without a watchdog heartbeat the pool recycles a worker whose
    // oldest call is older than this. A snapshot of a multi-GB project
    // is a single `VACUUM INTO` that can legitimately run for an hour.
    noSabWedgeTimeoutMs: 6 * 60 * 60_000,
  });
}

/**
 * Consistent copy of the live database at `tmpPath` (WAL checkpoint +
 * `VACUUM INTO`), taken on the maintenance worker so the window stays
 * responsive. A 62k-page project's snapshot ran for 45 minutes on the
 * main thread — no repaint, no input, "Not Responding". Falls back to the
 * main thread only when the worker cannot run it at all (RAM-only mode,
 * crashed worker), and then labels the stall for the freeze watchdog.
 */
async function snapshotDatabase(s: ProjectSession, tmpPath: string): Promise<void> {
  const database = s.getDb();
  const pool = s.maintenancePool;
  if (pool.isReady()) {
    try {
      try {
        await pool.call<void>('walCheckpoint', []);
      } catch (err) {
        if (err instanceof WriterUnavailableError) throw err;
        /* checkpoint is best-effort; VACUUM INTO still snapshots consistently */
      }
      await pool.call<void>('vacuumInto', [tmpPath]);
      return;
    } catch (err) {
      if (!(err instanceof WriterUnavailableError)) throw err;
      logger.log(
        'warn',
        'main',
        `db-maintenance unavailable (${err.message}) — taking the snapshot on the main thread.`,
      );
    }
  }
  try {
    database.walCheckpoint();
  } catch {
    /* best-effort; VACUUM INTO still snapshots consistently */
  }
  freezeWatchdog.setMainOp('save:vacuum');
  try {
    database.vacuumInto(tmpPath);
  } finally {
    freezeWatchdog.setMainOp('idle');
  }
}

/**
 * Settings ▸ Storage "auto-save every N URLs": once the crawl has moved
 * `N` URLs past the last save, rewrite the session's `.seoproject` so a
 * crash or power loss costs at most one batch. Only sessions bound to a
 * document take part — an unsaved crawl already lives in the on-disk
 * working copy (or, in RAM mode, has nowhere to go). One save at a time;
 * a threshold reached while one is in flight simply waits for the next
 * progress frame.
 */
function maybeBatchAutoSave(s: ProjectSession, p: CrawlProgress): void {
  const every = normalizeAutoSaveEveryUrls(prefsCache['autoSaveEveryUrls']);
  if (every === 0) return;
  // A fresh crawl restarts the counter — re-arm rather than waiting for it
  // to climb past the previous crawl's mark.
  if (p.crawled < s.autoSaveMark) s.autoSaveMark = 0;
  if (!p.running || !s.currentProjectPath || s.autoSaveInFlight || s.savingSnapshot) return;
  if (p.crawled - s.autoSaveMark < every) return;
  const documentPath = s.currentProjectPath;
  const at = p.crawled;
  s.autoSaveMark = at;
  s.autoSaveInFlight = true;
  saveProjectDocument(s, documentPath)
    .then(() => {
      logger.log('info', 'main', `Auto-saved ${documentPath} at ${at} crawled URLs.`);
    })
    .catch((err: unknown) => {
      logger.log(
        'warn',
        'main',
        `Auto-save of ${documentPath} failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    })
    .finally(() => {
      s.autoSaveInFlight = false;
    });
}

/**
 * `snapshotDatabase` with the window title flipped to "Saving…" for its
 * duration — the only feedback a snapshot that now runs off-thread would
 * otherwise have, since the window no longer freezes to announce it.
 */
async function snapshotDatabaseWithTitle(s: ProjectSession, tmpPath: string): Promise<void> {
  s.savingSnapshot = true;
  updateWindowTitle(s);
  try {
    await snapshotDatabase(s, tmpPath);
  } finally {
    s.savingSnapshot = false;
    updateWindowTitle(s);
  }
}

/**
 * Overview aggregate for the sidebar: cached by data signature and
 * single-flighted. On the 62k-page crawl in the field report the sidebar
 * re-issued this every 30 s after the crawl had finished, each copy ran
 * past its timeout on a reader worker and was left running there, and
 * within minutes every reader slot was busy with an abandoned aggregate.
 * Two equal signatures mean nothing was committed in between, so the
 * previous numbers are the correct answer; while one is running, a second
 * poll waits for it rather than starting another.
 */
function overviewCountsFor(sess: ProjectSession): Promise<OverviewCounts> {
  const db = sess.getDb();
  let sig: string | null = null;
  try {
    sig = db.dataSignature();
  } catch {
    sig = null;
  }
  if (sig !== null && sess.overviewCache && sess.overviewCache.sig === sig) {
    return Promise.resolve(sess.overviewCache.value);
  }
  if (sess.overviewInFlight) return sess.overviewInFlight;
  const startSig = sig;
  // `callReaderOrFallback` picks the pool of the session in context, and
  // callers without one (scheduler, crawler callbacks) would get the primary
  // window's: read the project that was asked for.
  const run = sessionStore
    .run(sess, () =>
      callReaderOrFallback<OverviewCounts>('getOverviewCounts', [], () =>
        db.getOverviewCountsAsync(),
      ),
    )
    .then((value) => {
      // Keyed by the signature read BEFORE the scan: a commit that lands
      // mid-scan changes the signature the next poll reads, so that poll
      // recomputes instead of trusting numbers that may predate it.
      if (startSig !== null) sess.overviewCache = { sig: startSig, value };
      return value;
    })
    .finally(() => {
      if (sess.overviewInFlight === run) sess.overviewInFlight = null;
    });
  sess.overviewInFlight = run;
  return run;
}

/**
 * Overview counts for a report or export: the sidebar's cached, reader-
 * worker read, or the main-thread read when no worker can serve it (a
 * heavy read refuses the fallback while workers restart, but an export
 * the user asked for should still run).
 */
async function reportCountsFor(sess: ProjectSession): Promise<OverviewCounts> {
  try {
    return await overviewCountsFor(sess);
  } catch {
    return sess.getDb().getOverviewCounts();
  }
}

/**
 * What both webhooks report (crawl finished, scheduled crawl finished),
 * read off the main thread. An overview read already under way may have
 * started before the crawl's last passes were written. The sidebar corrects
 * that on its next poll; a webhook is sent once, so it waits for that read
 * and asks again, which costs nothing when the data has not changed.
 */
async function webhookCountsFor(sess: ProjectSession): Promise<WebhookCounts> {
  const db = sess.getDb();
  await sess.overviewInFlight?.catch(() => undefined);
  const [summary, counts] = await Promise.all([
    sessionStore.run(sess, () =>
      callReaderOrFallback<CrawlSummary>('getSummary', [], () => db.getSummary()),
    ),
    reportCountsFor(sess),
  ]);
  if (sess.db !== db) throw new Error('another project was opened meanwhile');
  return { summary, issues: counts.issues };
}

/**
 * The HTML / PDF report's reads for the current project, done on the
 * reader worker: the per-issue page lists add one query per issue, which
 * on a large project would otherwise stall the main process.
 */
async function htmlReportDataFor(
  sess: ProjectSession,
  maxUrlsPerIssue: number,
): Promise<HtmlReportData> {
  const db = sess.getDb();
  const counts = await reportCountsFor(sess);
  const categories = htmlReportIssueCategories(counts);
  const sampleLimit = issueSampleLimit(maxUrlsPerIssue);
  const top = (column: 'response_time_ms' | 'depth' | 'outlinks'): Promise<TopUrlsRow[]> =>
    callReaderOrFallback<TopUrlsRow[]>('topUrlsBy', [column, 25, 'desc'], () =>
      db.topUrlsBy(column, 25),
    );
  const [summary, slowest, deepest, fanout, issueUrls] = await Promise.all([
    callReaderOrFallback<CrawlSummary>('getSummary', [], () => db.getSummary()),
    top('response_time_ms'),
    top('depth'),
    top('outlinks'),
    callReaderOrFallback<Record<string, IssueUrlSample[]>>(
      'issueUrlSamples',
      [categories, sampleLimit],
      () => db.issueUrlSamples(categories, sampleLimit),
    ),
  ]);
  return { summary, counts, slowest, deepest, fanout, issueUrls };
}

/** Affected pages listed per issue in the PDF report — a printable
 *  summary; the HTML report lists more and the Issues export all. */
const PDF_MAX_URLS_PER_ISSUE = 25;

/**
 * Bring a just-opened project's query-planner statistics up to date in the
 * background. Projects saved by v1.1.9 or older carry statistics up to ten
 * times smaller than their tables, which made some lists scan every link
 * (see `ProjectDb.optimize`). A no-op when they are current. Maintenance
 * worker only: without workers the refresh is not worth blocking the main
 * thread for.
 */
function refreshPlannerStatsOffThread(s: ProjectSession): void {
  if (!s.maintenancePool.isReady()) return;
  void s.maintenancePool.call<void>('optimize', []).catch((err: unknown) => {
    logger.log(
      'warn',
      'main',
      `planner statistics refresh failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  });
}

/**
 * Rebuild `urls_issues` in the background when it was last written by an
 * older definition set (see ISSUE_MATERIALISATION_VERSION). Skipped while
 * a crawl runs — the crawler schedules its own passes.
 */
function scheduleIssueMaterialisationIfStale(s: ProjectSession): void {
  if (s.activeCrawler) return;
  let stale = false;
  try {
    stale = s.getDb().issueMaterialisationStale();
  } catch {
    return;
  }
  if (!stale) return;
  logger.log(
    'info',
    'main',
    'urls_issues predates the current issue definitions — rebuilding it in the background.',
  );
  void recomputeIssuesViaPool(s, EXPENSIVE_ISSUE_DEFINITIONS)
    .then(() => {
      // Derived data only — refresh the sidebar without marking the
      // project dirty.
      s.overviewCache = null;
      s.send(IPC.dataChanged);
    })
    .catch((err: unknown) => {
      logger.log(
        'warn',
        'main',
        `background issue materialisation failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    });
}

async function runDbPassViaPool(
  session: ProjectSession,
  method: string,
): Promise<void> {
  if (!session.writerPool.isReady()) {
    // No worker pool at all (RAM-only mode, or init failed) — the main
    // thread is the only place this can run, heavy or not.
    const db = session.getDb();
    const fn = (db as unknown as Record<string, unknown>)[method];
    if (typeof fn === 'function') (fn as () => void).call(db);
    return;
  }
  try {
    await session.writerPool.call<void>(method, []);
  } catch (err) {
    // WriterUnavailableError only — see recomputeIssuesViaPool.
    if (!(err instanceof WriterUnavailableError)) throw err;
    if (MEMORY_HEAVY_PASSES.has(method)) {
      // Skip rather than escalate. The affected column keeps its previous
      // values, which is recoverable; a dead main process is not.
      logger.log(
        'error',
        'main',
        `db-writer died during ${method} (${err.message}) — skipping this pass ` +
          'rather than re-running it on the main thread. Results are complete ' +
          'apart from this metric; re-crawl or reopen the project to retry.',
      );
      return;
    }
    logger.log(
      'warn',
      'main',
      `db-writer unavailable (${err.message}) — running ${method} on main thread.`,
    );
    const db = session.getDb();
    const fn = (db as unknown as Record<string, unknown>)[method];
    if (typeof fn === 'function') (fn as () => void).call(db);
  }
}

/**
 * Generic per-call writer dispatcher used by the crawler's hot-path
 * sync writes (`upsertUrl` for redirects/non-HTML/network-fail rows,
 * `updateExternalProbe`, `setUrlHeaders`, `setSitemapUrls`,
 * `checkpointQueue`). Routing them through the writer worker keeps
 * SQLite to a single writer connection during a crawl — `busy_timeout`
 * is no longer load-bearing because there is nothing to contend with.
 * Falls back to running on the main-thread `ProjectDb` when the worker
 * is crashed/restarting so writes still happen.
 */
async function dbCallViaPool<T>(
  session: ProjectSession,
  method: string,
  args: unknown[],
): Promise<T> {
  if (!session.writerPool.isReady()) {
    const db = session.getDb();
    const fn = (db as unknown as Record<string, unknown>)[method];
    if (typeof fn !== 'function') {
      throw new Error(`dbCallViaPool: unknown method ${method}`);
    }
    return (fn as (...a: unknown[]) => T).apply(db, args);
  }
  try {
    return await session.writerPool.call<T>(method, args);
  } catch (err) {
    // WriterUnavailableError only — see recomputeIssuesViaPool.
    if (!(err instanceof WriterUnavailableError)) throw err;
    logger.log(
      'warn',
      'main',
      `dbCall(${method}) fell back to main-thread: ${err.message}`,
    );
    const db = session.getDb();
    const fn = (db as unknown as Record<string, unknown>)[method];
    if (typeof fn !== 'function') {
      throw new Error(`dbCallViaPool fallback: unknown method ${method}`);
    }
    return (fn as (...a: unknown[]) => T).apply(db, args);
  }
}

/**
 * Deep-merge a stored (possibly-partial) crawl config over the defaults,
 * filling the nested bags (`jsRender`, `performanceBudget`) that a plain
 * spread would clobber. Shared by the crash-recovery hydration and the
 * per-project config get/open paths so every read produces a complete,
 * well-formed `CrawlConfig`.
 */
function mergeCrawlConfig(stored: Partial<CrawlConfig>): CrawlConfig {
  const parsed = dropMistypedFields(stored);
  return {
    ...DEFAULT_CRAWL_CONFIG,
    ...parsed,
    jsRender: {
      ...DEFAULT_CRAWL_CONFIG.jsRender,
      ...(parsed.jsRender ?? {}),
      blockResources: {
        ...DEFAULT_CRAWL_CONFIG.jsRender.blockResources,
        ...(parsed.jsRender?.blockResources ?? {}),
      },
      screenshotMode:
        parsed.jsRender?.screenshotMode ??
        DEFAULT_CRAWL_CONFIG.jsRender.screenshotMode,
      mobileScreenshot:
        parsed.jsRender?.mobileScreenshot ??
        DEFAULT_CRAWL_CONFIG.jsRender.mobileScreenshot,
      mobileUsability:
        parsed.jsRender?.mobileUsability ??
        DEFAULT_CRAWL_CONFIG.jsRender.mobileUsability,
      lcpCandidate:
        parsed.jsRender?.lcpCandidate ??
        DEFAULT_CRAWL_CONFIG.jsRender.lcpCandidate,
      a11yAudit:
        parsed.jsRender?.a11yAudit ?? DEFAULT_CRAWL_CONFIG.jsRender.a11yAudit,
    },
    performanceBudget: {
      ...DEFAULT_CRAWL_CONFIG.performanceBudget,
      ...(parsed.performanceBudget ?? {}),
    },
  };
}

/** Resolve the active project's DB — the calling window's session when an
 *  IPC handler is running (via AsyncLocalStorage), else the default one. */
function getDb(): ProjectDb {
  return currentSession().getDb();
}

// ── Crawl-config secret handling ───────────────────────────────────────────
//
// `CrawlConfig` carries credentials — HTTP-auth password/token, form-login
// values, proxy URLs that can embed `user:pass@`, custom header tokens. These
// must not sit in plaintext in preferences.json or the .seoproject, nor be
// handed to a colleague in a shared settings-export or to an MCP agent.
// `./config-secrets.ts` enumerates them and splits / blanks / restores them;
// the helpers below handle the at-rest envelope (prefs / project meta).

/** An MCP agent's list-mode URLs, cleaned the way the desktop's list
 *  editor cleans pasted text: trimmed, blank and `#` comment lines dropped,
 *  only http(s) URLs kept, duplicates collapsed (first one wins). */
function cleanBridgeUrlList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const value = item.trim();
    if (!value || value.startsWith('#')) continue;
    let parsed: URL;
    try {
      parsed = new URL(value);
    } catch {
      continue;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue;
    if (seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}

/** Serialize a config for at-rest storage: secrets are pulled out and the
 *  whole secret bundle is encrypted into one field, the rest stays plain
 *  (and human-diffable). Returns the JSON string to persist. */
function serializeConfigWithEncryptedSecrets(config: CrawlConfig): string {
  const { clean, secrets } = splitConfigSecrets(config);
  const payload: { config: CrawlConfig; secretsEnc?: string } = { config: clean };
  if (Object.keys(secrets).length > 0) {
    payload.secretsEnc = encryptString(JSON.stringify(secrets));
  }
  return JSON.stringify(payload);
}

/** Reverse of {@link serializeConfigWithEncryptedSecrets}. Accepts both the
 *  new `{config, secretsEnc}` envelope and a legacy bare-config JSON string
 *  (pre-encryption projects) so old files still load. Returns null on parse
 *  failure. */
function parseConfigWithEncryptedSecrets(raw: string): Partial<CrawlConfig> | null {
  try {
    const parsed = JSON.parse(raw) as
      | { config?: Partial<CrawlConfig>; secretsEnc?: string }
      | Partial<CrawlConfig>;
    if (
      parsed &&
      typeof parsed === 'object' &&
      'config' in parsed &&
      (parsed as { config?: unknown }).config
    ) {
      const env = parsed as { config: Partial<CrawlConfig>; secretsEnc?: string };
      const cfg = env.config;
      if (env.secretsEnc) {
        try {
          const secrets = JSON.parse(decryptString(env.secretsEnc)) as Record<string, string>;
          applyConfigSecrets(cfg as CrawlConfig, secrets);
        } catch {
          /* corrupt/undecryptable secrets — load the rest without them */
        }
      }
      return cfg;
    }
    // Legacy: the whole thing is a bare config object.
    return parsed as Partial<CrawlConfig>;
  } catch {
    return null;
  }
}

/** The primary window's scratch project, wiped and reused on every launch. */
function defaultScratchPath(): string {
  return join(app.getPath('userData'), 'projects', 'default.seoproject');
}

/** `p` with symlinks resolved, whether or not the file exists yet. */
function canonicalPath(p: string): string {
  for (const resolve of [
    () => realpathSync.native(p),
    () => join(realpathSync.native(dirname(p)), basename(p)),
  ]) {
    try {
      return resolve();
    } catch {
      /* not there — try the folder, then take the path as given */
    }
  }
  return p;
}

/**
 * True when `p` is a database the app itself works in: one a session has
 * open, the launch scratch, or a name the app reserves next to it (those are
 * deleted as leftovers). Writing a project file over one destroys what is
 * open and left the app unable to start a crawl, even after a restart.
 */
function isAppDatabasePath(p: string): boolean {
  const target = canonicalPath(resolvePath(p)).replace(/-(wal|shm|journal)$/i, '');
  const key = projectPathKey(target);
  const scratch = defaultScratchPath();
  for (const live of liveWorkingPaths(scratch)) {
    if (projectPathKey(canonicalPath(live)) === key) return true;
  }
  return (
    projectPathKey(dirname(target)) === projectPathKey(canonicalPath(dirname(scratch))) &&
    /^(work|agent|window)-/i.test(basename(target))
  );
}

/**
 * Move a launch scratch that is not a database out of the way. Up to v1.1.8 a
 * project could be saved over it, after which every launch failed with "file
 * is not a database". The file is kept: it is a saved project, and goes into
 * Open Recent so it can be found.
 */
function setAsideForeignScratch(): void {
  const path = defaultScratchPath();
  try {
    if (!existsSync(path) || statSync(path).size === 0) return;
    const format = detectProjectFormat(path);
    if (format === 'sqlite') return;
    const kept = join(dirname(path), `recovered-${Date.now()}.seoproject`);
    renameSync(path, kept);
    for (const suffix of ['-wal', '-shm']) rmSync(path + suffix, { force: true });
    if (format === 'archive') pushRecentProject(kept, new Date().toISOString());
    logger.log('warn', 'main', `The scratch project was not a database; kept as ${kept}`);
  } catch (err) {
    logger.log('warn', 'main', `Scratch project check failed: ${(err as Error).message}`);
  }
}

/** Monotonic suffix so each open gets its own working file. */
let workingDbCounter = 0;

/**
 * Working copies an open is still preparing (unpack, schema upgrade): live,
 * but not yet any session's `scratchPath`. An open finishing in another
 * window meanwhile sweeps stale copies, and must not take this one.
 */
const pendingWorkingPaths = new Set<string>();

/**
 * Allocate a fresh working-copy path under userData.
 *
 * A new file per open rather than reusing one fixed path: on Windows the
 * previous working database is still memory-mapped by the reader/writer
 * worker threads at the moment we want to replace it, and writing over a
 * mapped file fails. Swapping the pools onto a brand-new path sidesteps
 * the lock entirely; the old file is deleted afterwards, and any that
 * survive a crash are swept at startup.
 */
function newWorkingDbPath(): string {
  const dir = join(app.getPath('userData'), 'projects');
  mkdirSync(dir, { recursive: true });
  workingDbCounter += 1;
  return join(dir, `work-${process.pid}-${workingDbCounter}.seoproject`);
}

/**
 * Run `fn` against the project at `filePath` for a Compare.
 *
 * The file is opened from a private working copy (see `openCompareSource`)
 * that is listed as pending while it lives, so an Open Project finishing
 * in another window does not sweep it away mid-compare. The copy is
 * deleted afterwards whatever `fn` does.
 */
async function withCompareSource<T>(filePath: string, fn: (db: ProjectDb) => T): Promise<T> {
  const workingPath = newWorkingDbPath();
  pendingWorkingPaths.add(workingPath);
  try {
    let source: CompareSource;
    try {
      source = await openCompareSource(filePath, workingPath);
    } catch (err) {
      if (err instanceof NotAProjectError) throw new Error(L().errNotAProject);
      throw err;
    }
    try {
      return fn(source.db);
    } finally {
      await source.dispose();
    }
  } finally {
    pendingWorkingPaths.delete(workingPath);
  }
}

/**
 * Every working copy a live session in this process is currently using.
 *
 * Both sweeps must honour ALL of them. The mid-session sweep on Open
 * Project used to pass only the path it had just created, so opening a
 * project in one window deleted the live database of every OTHER window
 * and of every headless agent session. On Windows the unlink fails with a
 * sharing violation and is swallowed, but on macOS and Linux it succeeds:
 * the other window keeps running against an unlinked inode until one of
 * its SQLite connections reopens, then silently starts answering from a
 * fresh empty file — and its crawl is gone at restart.
 */
function liveWorkingPaths(extra?: string): ReadonlySet<string> {
  const live = new Set<string>(pendingWorkingPaths);
  if (extra) live.add(extra);
  for (const s of [
    defaultSession,
    ...sessionsByWc.values(),
    ...headlessSessions.values(),
  ]) {
    if (s.scratchPath) live.add(s.scratchPath);
  }
  return live;
}

/** Delete working copies orphaned by a crash (never a live one). */
function sweepStaleWorkingCopies(keep: ReadonlySet<string>): void {
  try {
    const dir = join(app.getPath('userData'), 'projects');
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir)) {
      // Working copies (`work-*`) plus crashed headless-agent scratch files
      // (`agent-*`) are the two throwaway families under projects/.
      const isWork = name.startsWith('work-');
      const isAgent = name.startsWith('agent-');
      if (!isWork && !isAgent) continue;
      const full = join(dir, name);
      // Includes the `-wal` / `-shm` sidecars of dead working copies.
      if (keep.has(full)) continue;
      const bare = full.replace(/-(wal|shm)$/, '');
      if (keep.has(bare)) continue;
      // Never delete the scratch file of a headless session that is live in
      // THIS process — the boot sweep runs before any exist, so this only
      // matters for the mid-session sweep on Open Project.
      if (isAgent) {
        let live = false;
        for (const s of headlessSessions.values()) {
          const own = s.ownedScratchPath;
          if (own && projectPathKey(own) === projectPathKey(bare)) {
            live = true;
            break;
          }
        }
        if (live) continue;
      }
      try {
        rmSync(full, { force: true });
      } catch {
        /* still locked by a second instance — leave it */
      }
    }
  } catch (err) {
    logger.log('warn', 'main', `working-copy sweep failed: ${(err as Error).message}`);
  }
}

/**
 * Rebuild the crawl config to restore into the UI when a project opens, so
 * the URL bar and mode reflect the crawl the project holds.
 *
 * Prefers the full `lastCrawlConfig` that the desktop / MCP launch path
 * persists (`launchCrawl`). When that key is absent — a project crawled by the
 * headless CLI, which drives the engine directly and never writes it, or one
 * saved by a build that predates `lastCrawlConfig` persistence — fall back to
 * the seed the crawler engine ALWAYS records under `startUrl`. Without this
 * fallback such a project reopens with a blank URL bar even though its tables
 * are full, because the restore only ever consulted `lastCrawlConfig`.
 *
 * List / sitemap crawls store a fingerprint under `startUrl` ("list:…" /
 * "sitemap:…"), not a display URL, so only an `http(s)` seed is adopted —
 * those modes are seeded from a file / sitemap, not a single URL-bar value.
 *
 * Returns null when nothing is recoverable (a fresh scratch project); callers
 * then leave the current config untouched.
 */
function restoreProjectConfig(db: ProjectDb): CrawlConfig | null {
  const raw = db.getMeta('lastCrawlConfig');
  if (raw) {
    const parsed = parseConfigWithEncryptedSecrets(raw);
    if (parsed) return mergeCrawlConfig(parsed);
  }
  const seed = db.getMeta('startUrl');
  if (seed && /^https?:\/\//i.test(seed)) {
    return mergeCrawlConfig({ startUrl: seed });
  }
  return null;
}

/**
 * Materialise a project document into a working database this session
 * can write to, then swap the DB + worker pools onto it.
 *
 * `documentPath` is what the user picked in the file dialog and what we
 * save back to; the database that actually gets opened is always a
 * private working copy. Compressed containers are expanded; legacy bare
 * SQLite projects are copied verbatim, so files written by older builds
 * keep opening — they simply become containers the next time they are
 * saved.
 */
/**
 * Open a project document in the current session. Resolves `false` when the
 * user kept the open project instead (see {@link confirmReplaceUnsaved}).
 */
async function openProjectAtPath(
  documentPath: string,
  opts: {
    /** Skip the unsaved-work question; the caller already has the answer. */
    discardUnsaved?: boolean;
  } = {},
): Promise<boolean> {
  const s = currentSession();
  if (!opts.discardUnsaved && !(await confirmReplaceUnsaved(s))) return false;
  const open = s.openQueue.then(async () => {
    s.setOpenProgress({ phase: 'opening' });
    try {
      await openProjectInSession(s, documentPath);
    } finally {
      s.setOpenProgress({ phase: 'done' });
    }
  });
  s.openQueue = open.catch(() => undefined);
  await open;
  return true;
}

/**
 * Before another project replaces the window's one, offer unsaved work the
 * same Save / Don't Save / Cancel choice closing the window does. Opening a
 * project used to swap the working copy out — and sweep it off disk — without
 * asking, so an unsaved crawl vanished. Resolves `false` on Cancel or when
 * the save fails or is cancelled. A headless (MCP agent) session has no
 * window and no user to ask.
 */
async function confirmReplaceUnsaved(s: ProjectSession): Promise<boolean> {
  if (s.kind === 'headless' || !s.dirty) return true;
  const win = s.window ?? mainWindow;
  if (!win || win.isDestroyed()) return true;
  const res = await dialog.showMessageBox(win, {
    type: 'warning',
    title: L().dlgUnsavedTitle,
    message: L().msgUnsavedChanges,
    detail: L().detailUnsavedChanges,
    buttons: [L().btnSaveChanges, L().btnDiscardChanges, L().btnCancel],
    defaultId: 0,
    cancelId: 2,
    noLink: true,
  });
  if (res.response === 2) return false;
  if (res.response === 1) return true;
  const target = s.currentProjectPath;
  if (!target) return (await runSaveProjectAs()) !== null;
  try {
    await saveProjectDocument(s, target);
    return true;
  } catch (err) {
    dialog.showErrorBox(L().dlgSaveFailedTitle, (err as Error).message);
    return false;
  }
}

async function openProjectInSession(s: ProjectSession, documentPath: string): Promise<void> {
  const format = detectProjectFormat(documentPath);
  if (format === 'unknown') throw new Error(L().errNotAProject);

  const workingPath = newWorkingDbPath();
  logger.log(
    'info',
    'main',
    `Opening project ${documentPath} (${format}) → working copy ${workingPath}`,
  );
  // Everything from here to `s.scratchPath = workingPath` below is
  // synchronous, so the copy is live from the moment it leaves this set.
  pendingWorkingPaths.add(workingPath);
  try {
    if (format === 'archive') {
      await unpackProject(documentPath, workingPath);
    } else {
      // Legacy project: a bare database. Copy rather than open in place so
      // the user's file stops accumulating SQLite sidecars.
      await copyFile(documentPath, workingPath);
    }
    // A project saved by an older version is upgraded on a worker while the
    // current project stays open: the window keeps responding, the dialog
    // shows the progress, and a failed upgrade leaves the open project as
    // it was. The `new ProjectDb` below then has nothing left to migrate.
    await upgradeProjectOffThread(workingPath, {
      onProgress: (p) => s.setOpenProgress({ phase: 'upgrading', ...p }),
    });
  } catch (err) {
    for (const suffix of ['', '-wal', '-shm']) {
      try {
        rmSync(workingPath + suffix, { force: true });
      } catch {
        /* still open on Windows — the startup sweep removes it */
      }
    }
    throw err;
  } finally {
    pendingWorkingPaths.delete(workingPath);
  }

  const running = s.activeCrawler;
  if (running) {
    running.stop();
    s.activeCrawler = null;
  }
  if (s.db) {
    try {
      s.db.close();
    } catch {
      // best-effort; new DB will replace it regardless
    }
    s.db = null;
  }
  const previousWorking = s.scratchPath;
  s.db = new ProjectDb(workingPath);
  s.scratchPath = workingPath;
  s.currentProjectPath = documentPath;
  s.dirty = false;
  const filePath = workingPath;
  // Opening a real `.seoproject` file always lands us in disk mode, even
  // when the previous project was an in-memory (RAM-only) scratch DB — the
  // pool `swap` below spins the worker pools up against the disk file.
  s.storageModeActive = 'disk';
  refreshMcpDiscovery();
  // Re-point this session's read-only worker at the new file. `swap`
  // cancels any in-flight requests with `reader-swapped`; the next IPC
  // call hits the freshly opened worker.
  try {
    s.readerPool.swap(filePath, freezeWatchdog.sharedBuffer);
  } catch (err) {
    logger.log(
      'warn',
      'main',
      `db-reader pool swap failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  try {
    s.writerPool.swap(filePath, freezeWatchdog.sharedBuffer);
  } catch (err) {
    logger.log(
      'warn',
      'main',
      `db-writer pool swap failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  try {
    s.maintenancePool.swap(filePath, null);
  } catch (err) {
    logger.log(
      'warn',
      'main',
      `db-maintenance pool swap failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  s.overviewCache = null;
  s.overviewInFlight = null;
  // A project saved by an older build carries a `urls_issues` table that
  // predates some of the counters now reading it. Rebuild it off-thread
  // so those sidebar rows show numbers, not 0, before the next crawl.
  // Statistics first: both run on the maintenance worker, in order, and the
  // rebuild is the kind of query that needs them.
  refreshPlannerStatsOffThread(s);
  scheduleIssueMaterialisationIfStale(s);
  // Recents and the title track the document the user knows about, not
  // the working copy backing it. A headless (MCP agent) open is invisible
  // to the user, so it must not push the agent's file into File → Open
  // Recent or rebuild the menu.
  if (s.kind !== 'headless') {
    pushRecentProject(documentPath, new Date().toISOString());
    rebuildMenu();
  }
  updateWindowTitle(s);
  // The database we just replaced is nobody's now — reclaim its disk.
  if (previousWorking && previousWorking !== workingPath) {
    sweepStaleWorkingCopies(liveWorkingPaths(workingPath));
  }
  // Rehydrate the crawl config from the project we just opened and push it
  // to the renderer so the UI reflects THIS project's saved settings
  // (per-project settings). Falls back to the engine's `startUrl` seed when
  // `lastCrawlConfig` is absent (CLI-crawled or legacy project) so the URL
  // bar isn't blank. Null when nothing is recoverable — the renderer then
  // keeps its current config.
  const projectConfig = restoreProjectConfig(s.db);
  if (projectConfig) s.lastCrawlConfig = projectConfig;
  s.send(IPC.projectConfigChanged, projectConfig);
  fireDataChanged(s);
  // `fireDataChanged` marks the session dirty — but loading a document is
  // not an edit to it.
  s.dirty = false;
  updateWindowTitle(s);
}

/**
 * Title shows the document name, with a leading dot when the working copy
 * has changes that are not in the saved archive yet. Unsaved scratch work
 * reads "Untitled" so it is obvious nothing is on disk.
 */
function updateWindowTitle(s: ProjectSession): void {
  // A headless (MCP agent) session has no window and must never retitle the
  // desktop window it would otherwise fall back to.
  if (s.kind === 'headless') return;
  const win = s.window ?? mainWindow;
  if (!win || win.isDestroyed()) return;
  const name = s.currentProjectPath
    ? basename(s.currentProjectPath)
    : L().titleUntitledProject;
  const mark = s.dirty ? '● ' : '';
  const saving = s.savingSnapshot ? `${L().titleSaving} ` : '';
  win.setTitle(`FreeCrawl SEO Tool v${app.getVersion()} — ${saving}${mark}${name}`);
}

/**
 * Flag the working copy as diverged from the saved archive. Called from
 * `fireDataChanged`, which every mutation already funnels through, so a
 * crawl, a delete, an import or an enrichment run all count.
 */
function markDirty(s: ProjectSession): void {
  if (s.dirty) return;
  s.dirty = true;
  updateWindowTitle(s);
}

/**
 * V2 Faz 1 — Screenshot PNGs are too big to sit in the database, so they
 * live on disk in a sidecar directory named after the file the session is
 * bound to: `<name>.screenshots/`.
 */
function screenshotDirFor(basePath: string): string {
  return join(dirname(basePath), `${basename(basePath)}.screenshots`);
}

/**
 * Sidecar for whatever this session is actually writing to. An unsaved
 * session has no document, so it falls back to the working/scratch database
 * in userData — keying this on the document alone meant screenshot capture
 * was silently disabled for every crawl until the user saved a project,
 * which is the common case and left the Screenshot tab permanently empty.
 */
function activeScreenshotDir(s: ProjectSession): string | null {
  const base = s.currentProjectPath || s.scratchPath;
  return base ? screenshotDirFor(base) : null;
}

/**
 * Write the working database to `documentPath` as a compressed container.
 *
 * `VACUUM INTO` is what makes the snapshot safe to take while the app is
 * running: it produces a self-contained, transactionally consistent copy,
 * where a plain file copy could catch a torn page or miss committed data
 * still sitting in the WAL.
 */
async function saveProjectDocument(
  s: ProjectSession,
  documentPath: string,
  opts: {
    /**
     * False for the MCP snapshot action, which writes a copy without moving
     * the session onto it. The sidecar handling below rewrites the LIVE
     * database, so it must only run when this save is the session's new
     * home — a snapshot doing it would leave the open project's rows
     * pointing into the snapshot's directory.
     */
    rebind?: boolean;
  } = {},
): Promise<{ bytesWritten: number; sourceBytes: number }> {
  if (isAppDatabasePath(documentPath)) throw new Error(L().errAppDatabaseFile);
  const database = s.getDb();
  // Screenshots sit beside the document rather than inside the archive, so
  // saving has to bring them along and re-point the rows at the new sidecar
  // — otherwise the saved copy names a directory that belongs to the
  // previous location and its Screenshot tab comes up blank. Covers the
  // first save too: captures taken while unsaved live in the userData
  // scratch sidecar. Runs BEFORE the snapshot below so the archive carries
  // the rewritten paths.
  const previousShotDir = activeScreenshotDir(s);
  const nextShotDir = screenshotDirFor(documentPath);
  if (
    opts.rebind !== false &&
    previousShotDir &&
    previousShotDir !== nextShotDir &&
    existsSync(previousShotDir)
  ) {
    try {
      cpSync(previousShotDir, nextShotDir, { recursive: true });
      database.remapScreenshotDir(previousShotDir, nextShotDir);
    } catch (err) {
      logger.log(
        'warn',
        'main',
        `Could not move the screenshots sidecar to ${nextShotDir}: ${
          err instanceof Error ? err.message : String(err)
        } — the saved project will have no screenshots.`,
      );
    }
  }
  const tmpPath = join(
    app.getPath('temp'),
    `freecrawl-save-${process.pid}-${workingDbCounter}-${Math.round(performance.now())}.seoproject`,
  );
  try {
    // `VACUUM INTO` rewrites the whole database in one synchronous call.
    // It runs on the maintenance worker's connection (a reader of the same
    // file) so the window stays live; RAM-only mode has no worker and
    // takes it on the main thread, labelled for the freeze watchdog.
    await snapshotDatabaseWithTitle(s, tmpPath);
    const result = await packProject(tmpPath, documentPath);
    s.currentProjectPath = documentPath;
    s.dirty = false;
    updateWindowTitle(s);
    // A headless (MCP agent) save is invisible to the user — keep the agent's
    // file out of File → Open Recent and don't rebuild the menu for it.
    if (s.kind !== 'headless') {
      pushRecentProject(documentPath, new Date().toISOString());
      rebuildMenu();
    }
    logger.log(
      'info',
      'main',
      `Saved ${documentPath}: ${(result.sourceBytes / 1048576).toFixed(1)} MB database → ` +
        `${(result.bytesWritten / 1048576).toFixed(1)} MB archive.`,
    );
    return result;
  } finally {
    try {
      rmSync(tmpPath, { force: true });
    } catch {
      /* best-effort tmp cleanup */
    }
  }
}

/**
 * Default file name offered by Save As: the domain of the site that was
 * crawled, so the common case is press-Enter. Falls back to a previously
 * chosen project name, then to a generic label when nothing has been
 * crawled yet.
 */
/** A stored page as Markdown — on a parser worker when the pool is up,
 *  inline otherwise (tests, pool start-up). */
async function pageMarkdown(html: string, url: string): Promise<string> {
  const selector = currentSession().lastCrawlConfig?.contentAreaSelector;
  if (parserPool.isReady()) {
    try {
      return await parserPool.markdown(html, url, selector);
    } catch {
      // Worker timeout / crash — fall through to the inline conversion.
    }
  }
  return htmlToMarkdown(html, url, { contentAreaSelector: selector });
}

/**
 * Write one `.md` per stored HTML page (rendered DOM preferred, else the
 * raw body) plus `index.csv` (url, title, file). File names are a short
 * slug of the path plus a hash of the URL — unique, and well inside the
 * Windows path limit whatever the URL length.
 */
async function exportAllPageMarkdown(
  db: ProjectDb,
  outputDir: string,
): Promise<{ files: number; skipped: number }> {
  const pagesDir = join(outputDir, 'pages');
  await mkdir(pagesDir, { recursive: true });
  const pages = db.listPagesWithSource();
  const index: string[] = ['url,title,file'];
  const csv = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  let files = 0;
  let skipped = 0;
  let cursor = 0;
  const worker = async (): Promise<void> => {
    while (cursor < pages.length) {
      const page = pages[cursor++]!;
      const src = db.getUrlSource(page.id);
      const html = src?.renderedBody || src?.body || '';
      if (!html) {
        skipped++;
        continue;
      }
      const md = await pageMarkdown(html, page.url);
      let slug = 'page';
      try {
        const u = new URL(page.url);
        slug = `${u.hostname}${u.pathname}`
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 60) || 'page';
      } catch {
        /* keep the fallback */
      }
      const hash = createHash('sha1').update(page.url).digest('hex').slice(0, 8);
      const file = `${slug}-${hash}.md`;
      await writeFile(join(pagesDir, file), md, 'utf8');
      index.push([csv(page.url), csv(page.title ?? ''), csv(`pages/${file}`)].join(','));
      files++;
    }
  };
  await Promise.all(Array.from({ length: 4 }, () => worker()));
  await writeFile(join(outputDir, 'index.csv'), '\ufeff' + index.join('\n') + '\n', 'utf8');
  return { files, skipped };
}

/**
 * Default file name for an export's save dialog, built from the user's
 * pattern (Settings → Storage → Export file names; `{report}`, `{date}`,
 * `{domain}`, …). The default pattern keeps the historical names.
 */
function exportFileName(report: string, ext: string, s: ProjectSession = currentSession()): string {
  const raw = prefsCache['exportFilenamePattern'];
  const pattern = typeof raw === 'string' ? raw : '';
  let project = '';
  try {
    project = suggestedProjectName(s);
  } catch {
    project = '';
  }
  const url = s.lastCrawlConfig?.startUrl ?? '';
  return `${applyExportFilenamePattern(pattern, { report, url, project })}.${ext}`;
}

function suggestedProjectName(s: ProjectSession): string {
  const sanitise = (raw: string): string =>
    Array.from(raw)
      // Windows rejects \ / : * ? " < > | and every control character in
      // a file name; leading/trailing dots and spaces are invalid there
      // too. Mapping by code point instead of matching a regex keeps the
      // control-char range out of the pattern entirely.
      .map((ch) => (ch.codePointAt(0)! < 0x20 || '\\/:*?"<>|'.includes(ch) ? '-' : ch))
      .join('')
      .replace(/^[\s.]+|[\s.]+$/g, '')
      .slice(0, 80);

  try {
    const saved = s.getDb().getMeta('projectName');
    if (saved && saved.trim()) return sanitise(saved) || 'crawl';
  } catch {
    /* fall through to the crawl config */
  }
  const startUrl = s.lastCrawlConfig?.startUrl?.trim();
  if (startUrl) {
    try {
      const host = new URL(startUrl).hostname.replace(/^www\./i, '');
      if (host) return sanitise(host) || 'crawl';
    } catch {
      /* not a parseable URL — fall through */
    }
  }
  return 'crawl';
}

/**
 * Save As: ask where/what to call it, then write the container. The save
 * dialog doubles as the project-name prompt — pre-filled with the crawled
 * domain, and whatever the user types becomes the project's name.
 */
async function runSaveProjectAs(): Promise<{
  filePath: string;
  bytesWritten: number;
} | null> {
  const win = dialogParent();
  if (!win) return null;
  // Honour the user-configured default save directory (Settings →
  // Storage). Falls back to the OS Documents folder when unset.
  loadPrefs();
  const baseDir = (() => {
    const raw = prefsCache['projectSaveDir'];
    if (typeof raw === 'string' && raw.trim().length > 0) return raw;
    return app.getPath('documents');
  })();
  const sess = currentSession();
  const res = await dialog.showSaveDialog(win, {
    title: L().dlgSaveProjectAsTitle,
    defaultPath: join(baseDir, `${suggestedProjectName(sess)}.seoproject`),
    filters: [
      { name: L().filterFreeCrawlProject, extensions: ['seoproject'] },
      { name: L().filterAllFiles, extensions: ['*'] },
    ],
  });
  if (res.canceled || !res.filePath) return null;
  const target = res.filePath;
  try {
    const { bytesWritten, sourceBytes } = await saveProjectDocument(sess, target);
    try {
      sess.getDb().setMeta('projectName', basename(target, '.seoproject'));
    } catch {
      /* the name is cosmetic — never fail a save over it */
    }
    await dialog.showMessageBox(win, {
      type: 'info',
      title: L().dlgProjectSavedTitle,
      message: L()
        .msgProjectSaved.replace('{size}', (bytesWritten / 1048576).toFixed(1))
        .replace('{from}', (sourceBytes / 1048576).toFixed(1)),
      detail: target,
      buttons: [L().btnOk],
      noLink: true,
    });
    return { filePath: target, bytesWritten };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.log('error', 'main', `Save Project As failed: ${message}`);
    dialog.showErrorBox(L().dlgSaveFailedTitle, message);
    return null;
  }
}

/**
 * Ask before closing a window whose crawl results are not in the project
 * file yet.
 *
 * A project is a document now: results accumulate in a working copy and
 * only land in the `.seoproject` archive on save. Closing without asking
 * would strand them, so the window's `close` is held back until the user
 * answers. `close` (not `before-quit`) is the right hook because on
 * Windows and Linux the last window is destroyed *before* the app quits,
 * leaving nothing to parent a modal on.
 */
function attachUnsavedGuard(win: BrowserWindow): void {
  let allowClose = false;
  win.on('close', (event) => {
    if (allowClose) return;
    const s = sessionFor(win.webContents);
    if (!s.dirty) return;
    event.preventDefault();
    void (async () => {
      const res = await dialog.showMessageBox(win, {
        type: 'warning',
        title: L().dlgUnsavedTitle,
        message: L().msgUnsavedChanges,
        detail: L().detailUnsavedChanges,
        buttons: [L().btnSaveChanges, L().btnDiscardChanges, L().btnCancel],
        defaultId: 0,
        cancelId: 2,
        noLink: true,
      });
      if (res.response === 2) {
        // Cancel — stay open, and disarm any quit that was waiting on this
        // prompt so the app doesn't tear itself down the moment the last
        // other window closes.
        cancelPendingQuit();
        return;
      }
      if (res.response === 0) {
        const target = s.currentProjectPath;
        const saved = target
          ? await saveProjectDocument(s, target).then(
              () => true,
              (err: unknown) => {
                dialog.showErrorBox(L().dlgSaveFailedTitle, (err as Error).message);
                return false;
              },
            )
          : (await runSaveProjectAs()) !== null;
        // A failed or cancelled save must not throw the data away.
        if (!saved) {
          cancelPendingQuit();
          return;
        }
      }
      allowClose = true;
      s.dirty = false;
      win.close();
    })();
  });
}

/** Save to the bound document, falling back to Save As when there is none. */
async function runSaveProject(): Promise<{
  filePath: string;
  bytesWritten: number;
} | null> {
  const sess = currentSession();
  if (!sess.currentProjectPath) return runSaveProjectAs();
  try {
    const { bytesWritten } = await saveProjectDocument(sess, sess.currentProjectPath);
    return { filePath: sess.currentProjectPath, bytesWritten };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.log('error', 'main', `Save failed: ${message}`);
    dialog.showErrorBox(L().dlgSaveFailedTitle, message);
    return null;
  }
}

/** Max recent entries retained (archived ones included). */
const RECENT_PROJECTS_CAP = 50;

/**
 * Full recent-projects list as objects. Legacy entries were bare path
 * strings — coerce them to `{ path }` on read so old preferences keep
 * working after the archived/tags upgrade.
 */
function getRecentProjectEntries(): RecentProject[] {
  const raw = prefsCache['recentProjects'];
  if (!Array.isArray(raw)) return [];
  const out: RecentProject[] = [];
  for (const item of raw) {
    if (typeof item === 'string' && item.length > 0) {
      out.push({ path: item });
    } else if (
      item &&
      typeof item === 'object' &&
      typeof (item as RecentProject).path === 'string' &&
      (item as RecentProject).path.length > 0
    ) {
      const e = item as RecentProject;
      out.push({
        path: e.path,
        archived: e.archived === true,
        tags: Array.isArray(e.tags)
          ? e.tags.filter((t): t is string => typeof t === 'string')
          : [],
        lastOpened: typeof e.lastOpened === 'string' ? e.lastOpened : undefined,
      });
    }
  }
  return out.slice(0, RECENT_PROJECTS_CAP);
}

function saveRecentProjectEntries(entries: RecentProject[]): void {
  prefsCache['recentProjects'] = entries.slice(0, RECENT_PROJECTS_CAP);
  schedulePrefsWrite();
}

/** Non-archived project paths for the File → Open Recent native menu. */
function getRecentProjects(): string[] {
  return getRecentProjectEntries()
    .filter((e) => !e.archived)
    .map((e) => e.path)
    .slice(0, 10);
}

function pushRecentProject(filePath: string, isoNow?: string): void {
  const entries = getRecentProjectEntries();
  const key = recentProjectKey(filePath);
  const existing = entries.find((e) => recentProjectKey(e.path) === key);
  const rest = entries.filter((e) => recentProjectKey(e.path) !== key);
  const merged: RecentProject = {
    path: resolvePath(filePath),
    archived: existing?.archived ?? false,
    tags: existing?.tags ?? [],
    lastOpened: isoNow ?? existing?.lastOpened,
  };
  saveRecentProjectEntries([merged, ...rest]);
}

function setRecentArchived(filePath: string, archived: boolean): void {
  const entries = getRecentProjectEntries();
  const e = entries.find((x) => x.path === filePath);
  if (!e) return;
  e.archived = archived;
  saveRecentProjectEntries(entries);
  rebuildMenu();
}

function setRecentTags(filePath: string, tags: string[]): void {
  const entries = getRecentProjectEntries();
  const e = entries.find((x) => x.path === filePath);
  if (!e) return;
  e.tags = Array.from(
    new Set(tags.map((t) => t.trim()).filter((t) => t.length > 0)),
  );
  saveRecentProjectEntries(entries);
}

function removeRecentProject(filePath: string): void {
  saveRecentProjectEntries(
    getRecentProjectEntries().filter((e) => e.path !== filePath),
  );
  rebuildMenu();
}

function clearRecentProjects(): void {
  prefsCache['recentProjects'] = [];
  schedulePrefsWrite();
  rebuildMenu();
}

/** The active UI language for native surfaces (menu, tray, dialogs).
 *
 *  An explicit saved choice wins; with no saved choice we follow the OS's
 *  language preferences, and English is the last resort. Same chain the
 *  renderer runs (`pickUiLanguage`), so the menu and the window can't
 *  disagree on a cold start. */
function getMenuLang(): MenuLang {
  return pickUiLanguage(prefsCache['uiLanguage'], app.getPreferredSystemLanguages());
}

/** The `uiTheme` pref, dark when unset or unknown. */
function getUiTheme(): UiTheme {
  return normalizeUiTheme(prefsCache['uiTheme']);
}

/** `surface-950` for the active theme — what a new window paints before
 *  the renderer does, so it never flashes the opposite shade. */
function windowBackgroundColor(): string {
  return UI_THEME_BACKGROUND[getUiTheme()];
}

/**
 * Make `theme` the app-wide colour theme: persist it (unless the renderer
 * already wrote the pref and this is the fan-out leg), point Chromium's
 * native theme at it so dialogs and scrollbars follow, re-tint every open
 * window, tell each renderer, and rebuild the menu so the View ▸ Theme
 * radio reflects it.
 */
function applyUiTheme(theme: UiTheme, opts: { persist: boolean }): void {
  if (opts.persist) {
    prefsCache['uiTheme'] = theme;
    schedulePrefsWrite();
  }
  nativeTheme.themeSource = theme;
  const bg = UI_THEME_BACKGROUND[theme];
  for (const w of BrowserWindow.getAllWindows()) {
    if (w.isDestroyed()) continue;
    w.setBackgroundColor(bg);
    w.webContents.send(IPC.themeChanged, theme);
  }
  rebuildMenu();
}

// `L()` itself lives in `menu-i18n.ts` so modules with no menu of their
// own (`languagetool.ts`, `language-detect.ts`) can localise their output
// without importing this file. Hand it the resolver now that `getMenuLang`
// is in scope; until this runs, `L()` answers in English.
setMenuLangProvider(getMenuLang);

function rebuildMenu(): void {
  // Idempotent and cheap; keeps Chromium's native theme (dialog chrome,
  // scrollbars, form controls) on the app's theme from the first build.
  nativeTheme.themeSource = getUiTheme();
  Menu.setApplicationMenu(
    buildAppMenu({
      lang: getMenuLang(),
      theme: getUiTheme(),
      onSetTheme: (theme) => applyUiTheme(theme, { persist: true }),
      onOpenLogs: () => openLogsWindow(focusedOwnerWcId()),
      onNewProjectWindow: () => createProjectWindow(),
      onOpenProject: () => runInFocusedSession(() => void promptOpenProject()),
      onOpenRecent: (path) => {
        // Opening is async now (a project file has to be decompressed into
        // its working copy first), so the failure path has to hang off the
        // promise — a sync try/catch would never see the rejection.
        runInFocusedSession(() => openProjectAtPath(path)).catch((err: unknown) => {
          dialog.showErrorBox(
            L().dlgOpenProjectFailedTitle,
            `${L().msgCouldNotOpenPath.replace('{path}', path)}\n\n${(err as Error).message}`,
          );
          // Drop the bad entry so it doesn't keep failing. Use the
          // object-model remover so archived/tags/lastOpened on the
          // OTHER recents are preserved (rebuilds the menu itself).
          removeRecentProject(path);
        });
      },
      onClearRecent: () => clearRecentProjects(),
      recentProjects: getRecentProjects(),
      onResetDiagnosticDialogs: () => resetDiagnosticDialogs(),
      onOpenLogsFolder: () => openLogsFolder(),
      onCheckForUpdates: () => void checkForUpdates(),
      onOpenLogAnalyzer: () => openLogAnalyzerWindow(),
      onEditCopy: () => {
        const win = BrowserWindow.getFocusedWindow();
        if (!win || win.isDestroyed()) return;
        // Project windows understand the 'edit-copy' menu event and run
        // the custom-table-copy → native-copy round-trip. Auxiliary
        // windows (Logs, Log Analyzer, viz popouts) don't subscribe to
        // menu events — give them the stock native copy directly so
        // Cmd+C on selected text keeps working there.
        const isProjectWindow =
          win === mainWindow || sessionsByWc.has(win.webContents.id);
        if (isProjectWindow) {
          win.webContents.send(IPC.menuEvent, 'edit-copy' satisfies MenuEvent);
        } else {
          win.webContents.copy();
        }
      },
    }),
  );
}

/**
 * Reveal the on-disk logs directory in the OS file manager. Falls back
 * to a dialog with the path if the directory hasn't been created yet
 * (e.g. running in a sandbox where userData is read-only).
 */
function openLogsFolder(): void {
  const dir = logger.getLogsDirectory();
  if (!dir) {
    if (mainWindow) {
      void dialog.showMessageBox(mainWindow, {
        type: 'warning',
        title: L().dlgLogsFolderUnavailableTitle,
        message: L().dlgLogsFolderUnavailableMsg,
        buttons: [L().btnOk],
        noLink: true,
      });
    }
    return;
  }
  void shell.openPath(dir);
}

/**
 * Wipe every `skipDiag:*` flag from the prefs so dismissed-with-checkbox
 * diagnostic popups can fire again. Logs a single line so the user gets
 * confirmation in the log panel.
 */
function resetDiagnosticDialogs(): void {
  loadPrefs();
  let removed = 0;
  for (const k of Object.keys(prefsCache)) {
    if (k.startsWith('skipDiag:')) {
      delete prefsCache[k];
      removed++;
    }
  }
  shownDiagnosticDialogs.clear();
  if (removed > 0) schedulePrefsWrite();
  logger.log(
    'info',
    'main',
    `Diagnostic warnings reset (${removed} suppressed dialog${removed === 1 ? '' : 's'} re-enabled).`,
  );
  if (mainWindow) {
    void dialog.showMessageBox(mainWindow, {
      type: 'info',
      title: L().dlgDiagResetTitle,
      message:
        removed === 0
          ? L().dlgDiagResetNoneMsg
          : L().msgDiagResetDone.replace('{n}', String(removed)),
      buttons: [L().btnOk],
      noLink: true,
    });
  }
}

/**
 * Compare two semver strings (X.Y.Z, optional `v` prefix). Returns
 *   -1 if `a < b`,  0 if equal,  +1 if `a > b`.
 * Pre-release suffixes are ignored — the user's installed build is
 * compared against the release tag's release-line only. Sufficient for
 * a "should I show an update prompt?" decision; full semver semantics
 * would need a dependency we'd rather not pull in for one menu item.
 */
function compareSemver(a: string, b: string): number {
  const norm = (s: string) =>
    s
      .trim()
      .replace(/^v/, '')
      .split('-')[0]!
      .split('.')
      .map((p) => parseInt(p, 10) || 0);
  const pa = norm(a);
  const pb = norm(b);
  for (let i = 0; i < 3; i++) {
    const av = pa[i] ?? 0;
    const bv = pb[i] ?? 0;
    if (av < bv) return -1;
    if (av > bv) return 1;
  }
  return 0;
}

interface GitHubReleaseAsset {
  name: string;
  browser_download_url: string;
  size?: number;
}

interface GitHubLatestRelease {
  tag_name?: string;
  name?: string;
  html_url?: string;
  body?: string;
  draft?: boolean;
  prerelease?: boolean;
  published_at?: string;
  assets?: GitHubReleaseAsset[];
}

/**
 * Pick the installer asset for the current host platform/arch from a
 * GitHub Release's asset list. Returns null if no matching asset is
 * found — caller falls back to "open release page" so the user can
 * pick manually. Excludes electron-builder's `.blockmap` siblings; we
 * only want the user-runnable installer.
 */
function pickInstallerAsset(assets: GitHubReleaseAsset[]): GitHubReleaseAsset | null {
  const list = (assets ?? []).filter(
    (a) => a && typeof a.name === 'string' && !a.name.endsWith('.blockmap'),
  );
  if (process.platform === 'win32') {
    // The Windows release ships two `.exe` assets — the NSIS installer
    // (`…-Windows-Setup.exe`) and the standalone portable build
    // (`…-Windows-Portable.exe`). "Check for Updates" must offer the installer:
    // prefer the `Setup` asset, fall back to any non-portable `.exe`,
    // and only as a last resort take whatever `.exe` exists.
    const exes = list.filter((a) => /\.exe$/i.test(a.name));
    return (
      exes.find((a) => /setup/i.test(a.name)) ??
      exes.find((a) => !/portable/i.test(a.name)) ??
      exes[0] ??
      null
    );
  }
  if (process.platform === 'darwin') {
    // `process.arch` names the arch of the *binary*: an Apple Silicon Mac
    // running the Intel build under Rosetta reports 'x64' and would be
    // offered Intel builds forever, never able to self-heal onto the
    // native one. `app.runningUnderARM64Translation` is Electron's answer
    // to exactly that case, so together they name the real CPU.
    const isArm = process.arch === 'arm64' || app.runningUnderARM64Translation === true;
    // Since 1.0.0 the assets are `…-macOS-Apple-Silicon.dmg` and
    // `…-macOS-Intel.dmg` (release.yml); `…-arm64.dmg` / `…-x64.dmg` is
    // what a local `npm run build:mac` and every earlier release produced.
    const isArmDmg = (name: string) => /(apple-silicon|arm64)\.dmg$/i.test(name);
    if (isArm) {
      return list.find((a) => isArmDmg(a.name)) ?? null;
    }
    return list.find((a) => /\.dmg$/i.test(a.name) && !isArmDmg(a.name)) ?? null;
  }
  // Linux ships three package formats (AppImage / deb / rpm) and which one
  // fits is a distro question, so the caller opens the release page and
  // lets the user choose.
  return null;
}

/**
 * Strip a subset of GitHub-flavoured Markdown so it renders cleanly in
 * Electron's plain-text `dialog.showMessageBox` `detail` field. The
 * native dialog doesn't support markdown; this turns `**bold**`,
 * `[text](url)`, headings, code fences, and bullets into readable
 * plain text instead of leaving the raw `**` / `[…](…)` punctuation
 * in the user's face. Lossy by design — full notes are one click away
 * via "Open Release Page".
 */
function stripMarkdownToPlain(md: string): string {
  if (!md) return '';
  return md
    // Code fences: keep the inner code lines, drop the ``` markers.
    .replace(/```[^\n]*\n([\s\S]*?)```/g, (_m, code: string) => code.trimEnd())
    // Inline code: drop the backticks.
    .replace(/`([^`]+)`/g, '$1')
    // Images: ![alt](url) -> alt (drop URL since alt is the human-readable bit)
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    // Links: [text](url) -> text (url) so the URL is still visible.
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)')
    // Bold: **x** / __x__
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    // Italic: *x* / _x_ (single delimiter)
    .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1$2')
    .replace(/(^|[^_])_([^_\n]+)_(?!_)/g, '$1$2')
    // Strikethrough
    .replace(/~~([^~]+)~~/g, '$1')
    // Headings: drop the leading #'s, keep the text.
    .replace(/^#{1,6}\s+/gm, '')
    // Bullet list markers -> "• "
    .replace(/^\s*[-*+]\s+/gm, '• ')
    // Collapse runs of blank lines to at most one.
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Pref-key namespace for "Don't show again — version X.Y.Z" — re-uses
 * the existing `skipDiag:` prefix so the Help → Reset Diagnostic
 * Warnings menu also clears these. Keying is per-version so a NEW
 * release surfaces a fresh prompt even if the user dismissed the
 * previous one.
 */
function dismissedUpdatePrefKey(tag: string): string {
  return `skipDiag:update-${tag}`;
}

function isUpdateVersionDismissed(tag: string): boolean {
  loadPrefs();
  return prefsCache[dismissedUpdatePrefKey(tag)] === true;
}

function dismissUpdateVersion(tag: string): void {
  loadPrefs();
  prefsCache[dismissedUpdatePrefKey(tag)] = true;
  schedulePrefsWrite();
}

/**
 * Download an installer asset to the user's Downloads folder via
 * Electron's session download infrastructure (Chromium handles
 * redirects + connection management; we get progress + cancel events).
 * On success reveals the file in the OS file manager so the user can
 * double-click to install. Progress is surfaced through the main
 * window's taskbar/dock progress bar — no extra UI needed.
 *
 * No code-signing, so we cannot auto-execute the installer for the
 * user. Reveal-in-folder is the safest middle ground: kullanıcı one
 * click yapıyor, OS uyarısını bilinçli olarak geçiyor.
 */
async function downloadAndRevealInstaller(asset: GitHubReleaseAsset): Promise<void> {
  const win = mainWindow;
  if (!win) return;
  const downloadsDir = app.getPath('downloads');
  try {
    mkdirSync(downloadsDir, { recursive: true });
  } catch {
    /* getPath('downloads') always exists on Win/macOS but be defensive */
  }
  // `asset.name` comes from the GitHub Releases API — basename it so a
  // crafted name can't traverse out of the downloads directory. (The feed
  // URL is hardcoded + TLS, so this is defence in depth.)
  const savePath = join(downloadsDir, basename(asset.name));

  await new Promise<void>((resolve) => {
    const handler = (
      _e: { preventDefault: () => void; readonly defaultPrevented: boolean },
      item: DownloadItem,
    ) => {
      const url = item.getURL();
      // GitHub redirects browser_download_url → S3; both share the asset
      // filename, so we match on filename rather than exact URL.
      if (!url.includes(asset.name)) return;
      session.defaultSession.removeListener('will-download', handler);
      item.setSavePath(savePath);

      item.on('updated', (_evt, state) => {
        if (state === 'progressing' && !item.isPaused()) {
          const total = item.getTotalBytes();
          const received = item.getReceivedBytes();
          if (total > 0) {
            try {
              win.setProgressBar(received / total);
            } catch {
              /* window may be destroyed mid-download */
            }
          }
        }
      });

      item.once('done', (_evt, state) => {
        try {
          win.setProgressBar(-1);
        } catch {
          /* ignore */
        }
        if (state === 'completed') {
          try {
            shell.showItemInFolder(savePath);
          } catch {
            /* ignore — user can navigate manually */
          }
          void dialog.showMessageBox(win, {
            type: 'info',
            title: L().dlgDownloadCompleteTitle,
            message: L().msgDownloadComplete.replace('{name}', asset.name),
            detail:
              `${L().detailDownloadSaved.replace('{path}', savePath)}\n\n` +
              (process.platform === 'win32'
                ? L().detailDownloadSmartScreen
                : process.platform === 'darwin'
                  ? L().detailDownloadGatekeeper
                  : ''),
            buttons: [L().btnOk],
            noLink: true,
          });
        } else {
          void dialog.showMessageBox(win, {
            type: 'error',
            title: L().dlgDownloadFailedTitle,
            message: L().msgDownloadFailed.replace('{name}', asset.name),
            detail: L().detailDownloadFailed.replace('{state}', state),
            buttons: [L().btnOk],
            noLink: true,
          });
        }
        resolve();
      });
    };
    session.defaultSession.on('will-download', handler);
    try {
      session.defaultSession.downloadURL(asset.browser_download_url);
    } catch (err) {
      session.defaultSession.removeListener('will-download', handler);
      void dialog.showMessageBox(win, {
        type: 'error',
        title: L().dlgDownloadFailedTitle,
        message: L().dlgDownloadStartFailedMsg,
        detail: err instanceof Error ? err.message : String(err),
        buttons: [L().btnOk],
        noLink: true,
      });
      resolve();
    }
  });
}

/**
 * Update check. Hits the GitHub Releases API for the latest non-draft,
 * non-prerelease tag, compares it with `app.getVersion()`, and surfaces
 * a native dialog. Three outcomes:
 *   - up-to-date           → "You're on the latest version (vX.Y.Z)"
 *   - update available     → "v0.X.Y is available" + Download / Open Release Page / Later
 *   - network error / rate → "Couldn't check" with the underlying error
 *
 * `silent: true` is used by the one-shot startup auto-check — only the
 * "update available AND not dismissed by the user" outcome surfaces a
 * dialog; up-to-date / network errors / dismissed-versions stay quiet.
 * The manual menu invocation passes `silent: false` and always shows.
 *
 * No `electron-updater` dependency, no auto-install (that would need
 * macOS notarisation + Windows code-signing first). The Download
 * Installer button fetches the platform-matched asset to the user's
 * Downloads folder and reveals it in Explorer / Finder; user double-
 * clicks to upgrade.
 */
/**
 * Re-entrancy guard for `checkForUpdates`. Prevents stacked dialogs
 * when (a) the user clicks Help → Check for Updates while the silent
 * startup auto-check is still resolving its GitHub API request, or
 * (b) the user double-clicks the menu item before the first dialog
 * paints. Cleared in the `finally` block of `checkForUpdates`.
 */
let updateCheckInFlight = false;

async function checkForUpdates(opts: { silent?: boolean } = {}): Promise<void> {
  const silent = opts.silent === true;
  if (updateCheckInFlight) {
    logger.log(
      'debug',
      'main',
      `checkForUpdates skipped — another check is in progress (silent=${silent}).`,
    );
    return;
  }
  updateCheckInFlight = true;
  try {
    await runUpdateCheck(silent);
  } finally {
    updateCheckInFlight = false;
  }
}

async function runUpdateCheck(silent: boolean): Promise<void> {
  const win = mainWindow;
  if (!win) return;
  const installed = app.getVersion();
  const apiUrl =
    'https://api.github.com/repos/kemalai/FreeCrawl-SEO-Tool/releases/latest';

  let release: GitHubLatestRelease | null = null;
  let fetchError: string | null = null;
  try {
    const ac = new AbortController();
    const timeout = setTimeout(() => ac.abort(), 10_000);
    try {
      const res = await apiFetch(apiUrl, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': `FreeCrawl-SEO-Tool/${installed}`,
        },
        signal: ac.signal,
      });
      if (!res.ok) {
        fetchError = `GitHub API returned ${res.status} ${res.statusText}`;
      } else {
        release = (await res.json()) as GitHubLatestRelease;
      }
    } finally {
      clearTimeout(timeout);
    }
  } catch (err) {
    fetchError =
      err instanceof Error ? err.message : L().msgUnknownErrorGitHub;
  }

  if (fetchError || !release || !release.tag_name) {
    if (silent) {
      logger.log(
        'debug',
        'main',
        `Startup update check skipped: ${fetchError ?? 'no tag in response'}`,
      );
      return;
    }
    void dialog.showMessageBox(win, {
      type: 'warning',
      title: L().dlgUpdateCheckFailedTitle,
      message: L().dlgUpdateCheckFailedMsg,
      detail:
        (fetchError ?? L().msgNoReleaseTag) +
        '\n\n' +
        L().detailBrowseReleases.replace(
          '{url}',
          'https://github.com/kemalai/FreeCrawl-SEO-Tool/releases',
        ),
      buttons: [L().btnOpenReleasesPage, L().btnClose],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    }).then((r) => {
      if (r.response === 0) {
        void shell.openExternal(
          'https://github.com/kemalai/FreeCrawl-SEO-Tool/releases',
        );
      }
    });
    return;
  }

  const latest = release.tag_name;
  const cmp = compareSemver(installed, latest);
  if (cmp >= 0) {
    if (silent) return;
    void dialog.showMessageBox(win, {
      type: 'info',
      title: L().dlgUpToDateTitle,
      message: L().msgUpToDate.replace('{version}', installed),
      detail: release.published_at
        ? `${L().detailLatestRelease.replace('{tag}', latest)}\n${L().detailPublished.replace(
            '{date}',
            new Date(release.published_at).toLocaleString(),
          )}`
        : L().detailLatestRelease.replace('{tag}', latest),
      buttons: [L().btnOk],
      noLink: true,
    });
    return;
  }

  // User-suppressed this version via "Don't show this version again".
  // Startup auto-check honours the dismissal silently. Manual click
  // still shows so the user can re-decide / hit Download anyway.
  if (silent && isUpdateVersionDismissed(latest)) {
    logger.log('debug', 'main', `Startup update check: ${latest} dismissed by user.`);
    return;
  }

  // Newer version available. Strip raw markdown for a readable plain-
  // text preview in the native dialog (which doesn't support markdown);
  // the dialog stays roomy for ~1500 chars now that the user can stay
  // in-app to download instead of jumping to a browser.
  const notes = stripMarkdownToPlain(release.body ?? '');
  const notesPreview =
    notes.length > 1500 ? notes.slice(0, 1500).trimEnd() + '\n…' : notes;
  const installerAsset = pickInstallerAsset(release.assets ?? []);
  const detail =
    `${L()
      .detailInstalledLatest.replace('{installed}', installed)
      .replace('{latest}', latest)}\n\n` +
    (notesPreview
      ? `${L().detailReleaseNotes}\n${notesPreview}`
      : L().detailSeeReleasePage);

  // Three-way choice: in-app download (primary, when an asset matches the
  // host platform), open release page (always available — fallback for
  // Linux / unmatched arch), Later. Plus a "Don't show this version
  // again" checkbox keyed by tag so a NEW release re-prompts.
  const buttons = installerAsset
    ? [L().btnDownloadInstaller, L().btnOpenReleasePage, L().btnLater]
    : [L().btnOpenReleasePage, L().btnLater];
  const downloadBtn = installerAsset ? 0 : -1;
  const releasePageBtn = installerAsset ? 1 : 0;
  const laterBtn = installerAsset ? 2 : 1;

  const result = await dialog.showMessageBox(win, {
    type: 'info',
    title: L().dlgUpdateAvailableTitle,
    message: L().msgUpdateAvailable.replace('{version}', latest),
    detail,
    buttons,
    defaultId: downloadBtn >= 0 ? downloadBtn : releasePageBtn,
    cancelId: laterBtn,
    checkboxLabel: L().dlgDontShowVersionAgain,
    checkboxChecked: false,
    noLink: true,
  });

  if (result.checkboxChecked) {
    dismissUpdateVersion(latest);
  }

  if (result.response === downloadBtn && installerAsset) {
    await downloadAndRevealInstaller(installerAsset);
    return;
  }
  if (result.response === releasePageBtn) {
    const url =
      release?.html_url ??
      'https://github.com/kemalai/FreeCrawl-SEO-Tool/releases/latest';
    void shell.openExternal(url);
  }
}

async function promptOpenProject(): Promise<void> {
  const parent = dialogParent();
  if (!parent) return;
  const res = await dialog.showOpenDialog(parent, {
    title: L().dlgOpenProjectTitle,
    properties: ['openFile'],
    filters: [
      { name: L().filterFreeCrawlProject, extensions: ['seoproject', 'sqlite', 'db'] },
      { name: L().filterAllFiles, extensions: ['*'] },
    ],
  });
  if (res.canceled || res.filePaths.length === 0) return;
  try {
    await openProjectAtPath(res.filePaths[0]!);
  } catch (err) {
    dialog.showErrorBox(
      L().dlgOpenProjectFailedTitle,
      `${L().msgCouldNotOpenSelected}\n\n${(err as Error).message}`,
    );
  }
}

/** Window icon for Windows/Linux windows — macOS takes the Dock icon from
 *  the app bundle's .icns instead (BrowserWindow `icon` is a no-op there). */
const WINDOW_ICON = process.platform === 'darwin' ? {} : { icon: appIcon };

/** Tray icon — the FreeCrawl logo as a 32×32 white silhouette on a
 *  transparent background. White reads on Windows' dark tray; on macOS
 *  it's a template image (only the alpha channel matters there). */
const TRAY_ICON_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAACXBIWXMAAAsTAAALEwEAmpwYAAACoUlEQVRYhe2WW4iNURTHz2Bm3NK4NWUayrVIpryQZJRhhHJ5onjRhKZhJpEXESGTmtwLkxIJDxjyIl5MTWIU5VbGvIyEMS45KJef1un/Nbtv9neOy3Gevn99ndbea+3/3mv/19onkYgRI0aOABQDq4CTwJr/SVQEzALmAIuB3UAr8JNufAMmZpu4ENgGJOmJT0ATsA5Yrs1czSb5bOCJyH7o9xmwHZgL9JXfAKBR82+yQTwCOOOk105ZHZw65FsGPHay8vFfiEcBB4HPWuwFsExzAzW3WnYesB74CnwHdgHPgc6/Ia4ALkpEhi/AXmBQhP8wZcXQAZRrfCNw5U+I5wEtTvreAfVASQZdGKnhMjDUmZsBLPod4n7AMYe4DagyMaWJ6QPsVLotQ3XAWuAAUAsMVsXkZSIvAe6LuFPBBZrrnUYbzYp5CMwEHoVK0vQyJhP5cCfwATBS45OBo8B+T8wSXQ3KWn/gCH5cS0deCNyV43UTmL5Gie94cJ8mMieuSzF7nLHw6QMko7KYUJkY7qlxjFb92n0udPy2Aicce6lKzRZfoLHbERt4HUVeplMmRVysjmaCqgz5nlbKi5yxcuC91rCHZ0PEBhqiNnBBDltkX5Jd7/Gt1Jz55IcO8VLdcbOakvsQnTd9+MhLtfMudbOA4K3Z8ikAaoA7emACtKpJpUrLVK7MGfaZiIH5wFhVSs/7BzYpIKVw4IYrKmBIqBl1qC8Eyjc81Ys4XtdnOjKcCrIkEU/wbaBJzhUKDl61qZo/K/smMMmJ6wVMAXZoQ25WrCG1y75lV6t1p/k28Mojlg96TMbJbvPeX/ca5jsdOGRKJxqlvuAG1b37HXb6utnVUeSe9fKtHPVch/+kpMo0Z5CoVwLngBU5JY8RI5EBvwAD+Q6gT36I9wAAAABJRU5ErkJggg==';
let tray: Tray | null = null;
/** Rebuilds the tray context menu from the current UI language + window
 *  state. Hoisted out of `createTray` so the `uiLanguage` prefs path can
 *  refresh the tray labels too — previously only the window's
 *  show/hide/minimize/restore events did, so switching language left the
 *  tray in the old one until the window happened to be hidden. */
let rebuildTrayMenu: (() => void) | null = null;

/** Show the main window if it's hidden/minimized, else hide it to the tray.
 *  Non-destructive: closing the window still quits (unchanged behaviour) —
 *  the tray only toggles visibility while the app is running. */
function toggleMainWindow(): void {
  const win = mainWindow;
  if (!win || win.isDestroyed()) return;
  if (win.isVisible() && !win.isMinimized()) {
    win.hide();
  } else {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }
}

/** Create the system tray once. Left-click toggles the window; the context
 *  menu offers show/hide, stop the primary crawl, and quit. Failure is
 *  non-fatal — the app runs fine without a tray. */
function createTray(): void {
  if (tray) return;
  try {
    const img = nativeImage.createFromBuffer(
      Buffer.from(TRAY_ICON_PNG_BASE64, 'base64'),
    );
    // macOS menu-bar icons are template images so they invert with the theme.
    if (process.platform === 'darwin') img.setTemplateImage(true);
    const t = new Tray(img);
    t.setToolTip('FreeCrawl SEO Tool');
    const rebuild = (): void => {
      const labels = L();
      const win = mainWindow;
      const visible =
        !!win && !win.isDestroyed() && win.isVisible() && !win.isMinimized();
      t.setContextMenu(
        Menu.buildFromTemplate([
          {
            label: visible ? labels.trayHide : labels.trayShow,
            click: () => toggleMainWindow(),
          },
          { type: 'separator' },
          {
            label: labels.trayStopCrawl,
            click: () => runInPrimarySession(() => crawlController?.stopCrawl()),
          },
          { type: 'separator' },
          { label: labels.trayQuit, click: () => app.quit() },
        ]),
      );
    };
    rebuild();
    rebuildTrayMenu = rebuild;
    t.on('click', () => toggleMainWindow());
    tray = t;
    // Keep the show/hide label in sync with the primary window's state.
    const win = mainWindow;
    if (win) {
      win.on('show', rebuild);
      win.on('hide', rebuild);
      win.on('minimize', rebuild);
      win.on('restore', rebuild);
    }
  } catch (err) {
    logger.log(
      'warn',
      'main',
      `system tray init failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    ...WINDOW_ICON,
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    show: false,
    autoHideMenuBar: false,
    backgroundColor: windowBackgroundColor(),
    title: `FreeCrawl SEO Tool v${app.getVersion()}`,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      // sandbox stays false: enabling it was tried and blanks the renderer —
      // under a sandboxed preload `window.freecrawl` is never exposed (the
      // bundled preload isn't sandbox-compatible as built), so the React app
      // dies on its first IPC call while the native menu still renders. The
      // OS-sandbox loss is mitigated by contextIsolation:true plus the
      // app-wide window-open / will-navigate policy (installWebContentsPolicy),
      // which stops untrusted crawled content from ever loading in a frame.
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
      // Keep the renderer's frame loop at full rate even when the window
      // loses focus — otherwise focusing the Logs window throttles this
      // window's requestAnimationFrame, dropping its FPS and starving
      // the freeze-watchdog's renderer heartbeat (it then logs a false
      // STALL:RENDERER). The Logs window already sets this; the main
      // window needs it for the same reason.
      backgroundThrottling: false,
    },
  });
  // Multi-window Stage 1: bind the single default session to the primary
  // window so `session.send(...)` reaches this renderer. Stage 2 will
  // create a session per window here instead.
  defaultSession.window = mainWindow;

  mainWindow.on('ready-to-show', () => mainWindow?.show());

  // V1 Faz 8 — Custom CSS override. Lets users tweak colours / spacing
  // / typography without rebuilding the app. The file is read once per
  // window lifetime; users have to relaunch (or refocus) to pick up
  // edits. Best-effort: any read / inject error is logged and ignored
  // so a typo'd CSS file never bricks startup.
  mainWindow.webContents.on('did-finish-load', () => {
    try {
      const themePath = join(app.getPath('userData'), 'custom-theme.css');
      if (!existsSync(themePath)) return;
      const css = readFileSync(themePath, 'utf8');
      if (!css.trim()) return;
      void mainWindow?.webContents.insertCSS(css);
      logger.log('info', 'main', `Custom theme CSS injected from ${themePath}`);
    } catch (err) {
      logger.log(
        'warn',
        'main',
        `Custom theme CSS load failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  });

  // Keep the versioned title — prevent the renderer's <title> from overriding it.
  mainWindow.on('page-title-updated', (e) => e.preventDefault());

  // ESC exits fullscreen (matches the F11-toggle pairing on Windows and
  // the macOS native behaviour). Same handler also swallows the default
  // Electron dev-tools shortcuts (F12 + Ctrl/Cmd+Shift+I + Ctrl/Cmd+Alt+I)
  // so users can't open the inspector — productisation choice, not a
  // security one (renderer is sandboxed regardless).
  mainWindow.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'Escape' && mainWindow?.isFullScreen()) {
      mainWindow.setFullScreen(false);
      return;
    }
    const key = input.key.toLowerCase();
    const mod = input.control || input.meta;
    const isF12 = key === 'f12';
    const isCtrlShiftI = mod && input.shift && key === 'i';
    const isCtrlAltI = mod && input.alt && key === 'i';
    const isCtrlShiftJ = mod && input.shift && key === 'j';
    const isCtrlShiftC = mod && input.shift && key === 'c';
    if (isF12 || isCtrlShiftI || isCtrlAltI || isCtrlShiftJ || isCtrlShiftC) {
      e.preventDefault();
    }
  });

  // Belt-and-braces: if anything else (extension, programmatic call) tries
  // to open dev tools, slam them shut immediately.
  mainWindow.webContents.on('devtools-opened', () => {
    mainWindow?.webContents.closeDevTools();
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    // Only hand real web / mail links to the OS. Without a scheme allowlist a
    // crawl-derived `file://` / `smb://` / custom-protocol URL would be opened
    // with the user's privileges.
    if (isSafeExternalUrl(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });

  // Null the reference when the window closes so the ~15 `mainWindow?.…send()`
  // sites short-circuit instead of throwing "Object has been destroyed" — a
  // closed-but-non-null BrowserWindow still throws on `.webContents`. Matches
  // the Logs / Visualization / Log Analyzer windows, which already do this.
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  // The save prompt has to happen HERE, not in `before-quit`. Closing the
  // last window on Windows/Linux destroys it and only then quits, so by
  // the time `before-quit` runs there is no parent left to show a modal
  // on — the unsaved crawl would be dropped without a word.
  attachUnsavedGuard(mainWindow);

  if (process.env['ELECTRON_RENDERER_URL']) {
    void mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL']);
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'));
  }
  createTray();
  // The primary window resolves to `defaultSession` via `sessionFor`'s
  // fallback, so it needs no registry entry (avoids a stale entry if the
  // window is recreated on macOS activate).
}

/** Monotonic id for new project windows' scratch DB filenames. */
let projectWindowSeq = 0;

/**
 * Multi-window: open an additional top-level window that drives its OWN
 * project — its own in-memory/scratch DB, worker pools and crawler, fully
 * independent of the primary window. The renderer bundle is identical; the
 * session is resolved per-window via `sessionFor(webContents)`.
 */
function createProjectWindow(): void {
  const scratchPath = join(
    app.getPath('userData'),
    'projects',
    `window-${++projectWindowSeq}.seoproject`,
  );
  // This run's window numbers only go up, so a file by this name was left
  // by a run that crashed. It would be wiped on open anyway; opening it
  // first would also migrate that stale crawl on the main thread.
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      rmSync(scratchPath + suffix, { force: true });
    } catch {
      /* best-effort — reset() empties it on open regardless */
    }
  }
  const sess = new ProjectSession({
    readerPool: new DbReaderPool(),
    writerPool: new DbWriterPool(),
    scratchPath,
  });
  const win = new BrowserWindow({
    ...WINDOW_ICON,
    width: 1360,
    height: 860,
    minWidth: 1024,
    minHeight: 640,
    show: false,
    backgroundColor: windowBackgroundColor(),
    title: `FreeCrawl SEO Tool v${app.getVersion()}`,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  sess.window = win;
  // Capture the webContents id now. By the time 'closed' fires the native
  // window is already destroyed, so reading `win.webContents` inside that
  // handler throws "Object has been destroyed" — which, as an uncaught
  // exception, aborted both the map cleanup and teardown, leaking the
  // secondary session's pools, DB and throwaway scratch file.
  const wcId = win.webContents.id;
  sessionsByWc.set(wcId, sess);
  win.on('ready-to-show', () => win.show());
  win.on('page-title-updated', (e) => e.preventDefault());
  win.on('closed', () => {
    sessionsByWc.delete(wcId);
    void sess.teardown();
  });
  attachUnsavedGuard(win);
  if (process.env['ELECTRON_RENDERER_URL']) {
    void win.loadURL(process.env['ELECTRON_RENDERER_URL']);
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'));
  }
}

// ── Headless MCP-agent sessions (Issue #12, Faz 2) ───────────────────────

/** Monotonic id for headless agent sessions' scratch DB filenames + labels. */
let headlessSeq = 0;

/** Cap on concurrent headless sessions (each ≈ two worker threads plus a
 *  possible browser pool). Overridable from prefs so Faz 5's Settings row can
 *  raise it; clamped to a sane ceiling. */
function maxHeadlessSessions(): number {
  const raw = prefsCache['maxAgentSessions'];
  const n = typeof raw === 'number' && Number.isFinite(raw) ? Math.floor(raw) : 3;
  return Math.max(1, Math.min(8, n));
}

/** Idle time before a headless session is auto-reaped (Faz 4 wires the timer;
 *  advertised in capabilities now so clients can plan). */
function sessionIdleTtlMs(): number {
  const raw = prefsCache['agentSessionIdleMinutes'];
  const mins = typeof raw === 'number' && Number.isFinite(raw) ? raw : 30;
  return Math.max(1, Math.min(24 * 60, mins)) * 60_000;
}

/**
 * Spin up a window-less session an MCP agent drives over the bridge. Mirrors
 * `createProjectWindow`'s resource setup (own reader/writer pools + a private
 * scratch DB) minus the BrowserWindow. Registered in `headlessSessions` under
 * a fresh bridge session id.
 */
function createHeadlessSession(opts: {
  label?: string;
  clientId: string | null;
}): ProjectSession {
  const seq = ++headlessSeq;
  const sessionId = `sess_${randomBytes(6).toString('hex')}`;
  const scratchPath = join(
    app.getPath('userData'),
    'projects',
    `agent-${seq}-${process.pid}.seoproject`,
  );
  const sess = new ProjectSession({
    readerPool: new DbReaderPool(),
    writerPool: new DbWriterPool(),
    scratchPath,
  });
  sess.kind = 'headless';
  sess.label = opts.label?.trim() || `agent-${seq}`;
  sess.bridgeSessionId = sessionId;
  sess.ownerClientId = opts.clientId;
  sess.createdAt = Date.now();
  sess.lastUsedAt = Date.now();
  headlessSessions.set(sessionId, sess);
  refreshMcpDiscovery();
  logger.log(
    'info',
    'mcp-bridge',
    `Headless session ${sessionId} (${sess.label}) created for client ${opts.clientId ?? '(anonymous)'}.`,
  );
  broadcastAgentsChanged();
  return sess;
}

/**
 * Tear down a headless session: drop it from the registries, release its
 * crawl lease + queue, dispose pools/DB/crawler (via `teardown`), and remove
 * its scratch DB sidecars + screenshot directory. Safe to call once.
 */
async function destroyHeadlessSession(sess: ProjectSession): Promise<void> {
  const id = sess.bridgeSessionId;
  if (id) {
    headlessSessions.delete(id);
    refreshMcpDiscovery();
    sessionRegistry.dropSession(id);
  }
  if (sess.currentProjectPath) {
    sessionsByProjectPath.delete(projectPathKey(sess.currentProjectPath));
  }
  sess.currentCrawlId = null;
  // Screenshot sidecar lives beside the working DB — teardown removes the DB
  // files but not this directory, so drop it explicitly to avoid a leak.
  const shotDir = sess.scratchPath ? screenshotDirFor(sess.scratchPath) : null;
  await sess.teardown();
  if (shotDir) {
    try {
      rmSync(shotDir, { recursive: true, force: true });
    } catch {
      /* best-effort — locked file is swept next launch */
    }
  }
  // This session's crawl (if any) is gone — reshare the concurrency budget
  // (which also broadcasts the Agents-indicator refresh).
  rebalanceGlobalConcurrency();
  if (id) {
    logger.log('info', 'mcp-bridge', `Headless session ${id} closed.`);
  }
}

/**
 * Validate an agent-supplied `.seoproject` path before opening/saving to it.
 * The path comes from an MCP client, so it is treated as untrusted: it must
 * be an absolute `.seoproject`, must not sit inside the app bundle, and —
 * depending on the operation — the file (open) or its parent dir (save) must
 * exist.
 */
function validateProjectPath(
  raw: unknown,
  opts: {
    mustExist: boolean;
    /** The argument's name in the tool, for the message. */
    field?: string;
  },
): { ok: true; normalized: string } | { ok: false; message: string } {
  const field = opts.field ?? 'projectPath';
  if (typeof raw !== 'string' || raw.trim() === '') {
    return { ok: false, message: `${field} must be a non-empty string.` };
  }
  const trimmed = raw.trim();
  if (!isAbsolute(trimmed)) {
    return { ok: false, message: `${field} must be an absolute path (got '${trimmed}').` };
  }
  const normalized = resolvePath(trimmed);
  if (!normalized.toLowerCase().endsWith('.seoproject')) {
    return { ok: false, message: `${field} must end with .seoproject.` };
  }
  // Never let an agent write into the app's own resources (asar / install dir).
  const appDir = resolvePath(app.getAppPath());
  if (normalized.toLowerCase().startsWith(appDir.toLowerCase())) {
    return { ok: false, message: `${field} must be outside the application directory.` };
  }
  if (isAppDatabasePath(normalized)) {
    return {
      ok: false,
      message:
        `${normalized} is a database the app itself is working in, not a saved project. ` +
        (opts.mustExist
          ? 'Copy it with project_save_as and use the copy.'
          : 'Choose a path outside the app data folder.'),
    };
  }
  if (opts.mustExist) {
    if (!existsSync(normalized)) {
      return { ok: false, message: `No such project file: ${normalized}` };
    }
  } else {
    const parent = dirname(normalized);
    if (!existsSync(parent)) {
      return { ok: false, message: `Parent directory does not exist: ${parent}` };
    }
  }
  return { ok: true, normalized };
}

/**
 * Validate an MCP-supplied export file path. The agent driving the bridge
 * reads crawled page content, so a prompt-injected `filePath` must not be
 * able to write into the app install dir or the app's own data dir
 * (preferences.json, credential stores, project working copies, the
 * mcp-bridge discovery file). Requires an absolute path outside both.
 * Returns the resolved path or throws with a clear message.
 */
function assertMcpExportPath(
  raw: unknown,
  opts: {
    /** The argument's name in the tool, for the message. */
    field?: string;
    /** The path names a folder the export creates, parents included. */
    folder?: boolean;
  } = {},
): string {
  const field = opts.field ?? 'filePath';
  const refuse = (message: string): never => {
    throw new BridgeRequestError({ error: 'bad-request', message });
  };
  if (typeof raw !== 'string' || raw.trim() === '') {
    return refuse(`${field} is required (MCP cannot open dialogs).`);
  }
  const trimmed = raw.trim();
  if (!isAbsolute(trimmed)) {
    return refuse(`${field} must be an absolute path (got '${trimmed}').`);
  }
  const normalized = resolvePath(trimmed);
  const key = projectPathKey(canonicalPath(normalized));
  for (const dir of [app.getAppPath(), app.getPath('userData')]) {
    const d = projectPathKey(canonicalPath(dir));
    if (key === d || key.startsWith(d + pathSep)) {
      return refuse(`${field} must be outside the application and application-data directories.`);
    }
  }
  if (!opts.folder && !existsSync(dirname(normalized))) {
    return refuse(`Folder does not exist: ${dirname(normalized)}`);
  }
  return normalized;
}

/** `validateProjectPath` for an action, which answers by throwing. */
function assertMcpProjectPath(raw: unknown, field: string): string {
  const v = validateProjectPath(raw, { mustExist: false, field });
  if (!v.ok) throw new BridgeRequestError({ error: 'invalid-project-path', message: v.message });
  return v.normalized;
}

/**
 * A `category` argument as the database knows it. The queries treat an
 * unknown one as "no filter", so a typo used to export every row, or send
 * every page to a paid AI provider.
 */
function agentCategory(raw: unknown): UrlCategory | undefined {
  if (raw === undefined || raw === null) return undefined;
  try {
    return resolveUrlCategory(raw);
  } catch (err) {
    throw new BridgeRequestError({ error: 'bad-request', message: (err as Error).message });
  }
}

/**
 * Whether a `ProjectSession` is worth advertising to MCP `session_list`.
 * Build the wire shape from a live session.
 */
function buildSessionInfo(
  sess: ProjectSession,
  sessionId: string,
): BridgeSessionInfo {
  const lease = sessionRegistry.peekLease(sessionId);
  let urlsCrawled = 0;
  try {
    urlsCrawled = sess.getDb().countUrls();
  } catch {
    urlsCrawled = 0;
  }
  return {
    sessionId,
    label: sess.label || (sess.kind === 'primary' ? 'Primary' : sessionId),
    kind: sess.kind,
    documentPath: sess.currentProjectPath || null,
    dbPath: sess.scratchPath ?? null,
    urlsCrawled,
    crawl: lease
      ? {
          crawlId: lease.crawlId,
          running: sess.latestProgress?.running ?? false,
          paused: sess.latestProgress?.paused ?? false,
          ownerClientId: lease.ownerClientId,
          startUrl: lease.startUrl,
          startedAt: lease.startedAt,
        }
      : null,
    ownerClientId: sess.ownerClientId,
    createdAt: sess.createdAt,
    lastUsedAt: sess.lastUsedAt,
  };
}

/**
 * Whether a renderer-supplied URL is safe to hand to `shell.openExternal`.
 * Restricts to the schemes a user actually expects a browser / mail client to
 * handle, blocking `file:`, `smb:`, and OS custom-protocol handlers.
 */
function isSafeExternalUrl(raw: string): boolean {
  try {
    const scheme = new URL(raw).protocol.toLowerCase();
    return scheme === 'http:' || scheme === 'https:' || scheme === 'mailto:';
  } catch {
    return false;
  }
}

/**
 * Apply the window-opening and navigation policy to EVERY renderer, current
 * and future.
 *
 * This used to be set only on `mainWindow`, and there was no `will-navigate`
 * guard anywhere. The renderer opens crawled URLs in ten places — the
 * broken-link context menu, several detail-panel tables, and the standalone
 * Visualization window's node menus — all of them `window.open(url,
 * '_blank')` on a URL that came from the crawled site. In any window other
 * than the main one (File → New Project Window, or the Visualization
 * window) Electron's default action is `allow`, so that opened a real
 * BrowserWindow on the attacker's page. `window.open(…, '_blank')` does not
 * imply `noopener`, so the child kept a live `window.opener` and could
 * navigate this app's window off `file://`. The preload re-runs on the new
 * document, which would hand an attacker origin the entire `window.freecrawl`
 * IPC surface — arbitrary file read via `logAnalyze`, arbitrary write via the
 * export handlers, credential writes via `integrationsSet`.
 *
 * Registering on `web-contents-created` means no future window can forget.
 */
function installWebContentsPolicy(): void {
  app.on('web-contents-created', (_event, contents) => {
    contents.setWindowOpenHandler(({ url }) => {
      // Hand real web/mail links to the OS browser; never let Electron
      // open a window of its own, which would carry our preload.
      if (isSafeExternalUrl(url)) void shell.openExternal(url);
      return { action: 'deny' };
    });

    contents.on('will-navigate', (event, url) => {
      // The renderer only ever legitimately navigates within its own
      // bundle (file:// in production, the Vite dev server in development).
      // Anything else is either a hijack attempt or an accident; send real
      // web links to the OS browser instead.
      const devUrl = process.env['ELECTRON_RENDERER_URL'];
      const allowed =
        url.startsWith('file://') || (devUrl ? url.startsWith(devUrl) : false);
      if (allowed) return;
      event.preventDefault();
      if (isSafeExternalUrl(url)) void shell.openExternal(url);
    });

    // Nothing here needs camera, microphone, geolocation or notifications.
    // Deny by default so a page that somehow loads can't prompt for them.
    contents.session.setPermissionRequestHandler((_wc, _permission, cb) => {
      cb(false);
    });
  });
}

/**
 * Open (or focus) the Logs popup for a specific project window. Loads the
 * same renderer bundle with `?logs=1&owner=<id>` so the LogsView filters to
 * that window's crawler entries (plus app-global infra logs). One Logs popup
 * per owner — re-invocations focus the existing one.
 */
function openLogsWindow(ownerWcId: number): void {
  const existing = logsWindows.get(ownerWcId);
  if (existing && !existing.isDestroyed()) {
    existing.show();
    existing.focus();
    return;
  }
  // Title hint so the user can tell two Logs windows apart: the owner's
  // open project name, else Primary / New Project.
  const ownerSession = sessionsByWc.get(ownerWcId) ?? defaultSession;
  const ownerLabel = ownerSession.currentProjectPath
    ? basename(ownerSession.currentProjectPath)
    : ownerSession === defaultSession
      ? L().winLabelPrimary
      : L().titleUntitledProject;
  const win = new BrowserWindow({
    ...WINDOW_ICON,
    width: 1000,
    height: 640,
    minWidth: 560,
    minHeight: 320,
    show: false,
    backgroundColor: windowBackgroundColor(),
    title: L().winLogsTitle.replace('{label}', ownerLabel),
    // Intentionally NOT a child of mainWindow — `parent: mainWindow`
    // links the two windows in the OS compositor (DWM on Windows) so
    // that when the main process is busy doing post-crawl recompute /
    // SQL aggregates, the Logs window's frame production stalls along
    // with mainWindow's, causing the user-visible "totally frozen"
    // state right after a crawl finishes. Standalone window dispatches
    // its frames independently.
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
      // Don't slow the renderer's frame loop just because the window
      // briefly loses focus during a drag.
      backgroundThrottling: false,
    },
  });
  win.setMenu(null);
  win.on('ready-to-show', () => win.show());
  win.on('page-title-updated', (e) => e.preventDefault());
  win.on('closed', () => {
    if (logsWindows.get(ownerWcId) === win) logsWindows.delete(ownerWcId);
  });

  // Same dev-tools lockdown as the main window.
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    const key = input.key.toLowerCase();
    const mod = input.control || input.meta;
    const isF12 = key === 'f12';
    const isCtrlShiftI = mod && input.shift && key === 'i';
    const isCtrlAltI = mod && input.alt && key === 'i';
    const isCtrlShiftJ = mod && input.shift && key === 'j';
    const isCtrlShiftC = mod && input.shift && key === 'c';
    if (isF12 || isCtrlShiftI || isCtrlAltI || isCtrlShiftJ || isCtrlShiftC) {
      e.preventDefault();
    }
  });
  win.webContents.on('devtools-opened', () => {
    win.webContents.closeDevTools();
  });

  if (process.env['ELECTRON_RENDERER_URL']) {
    void win.loadURL(`${process.env['ELECTRON_RENDERER_URL']}?logs=1&owner=${ownerWcId}`);
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'), {
      search: `logs=1&owner=${ownerWcId}`,
    });
  }
  logsWindows.set(ownerWcId, win);
  logger.log('info', 'main', 'Logs window opened');

  // Drag/resize busy signal — pause the renderer's live setState pump
  // while the user is moving/resizing the Logs window. Without this,
  // the renderer competes with the OS compositor for the main thread.
  //
  // Critical perf detail: Windows fires `move` once per pixel during
  // drag (50–80 calls/s). Doing meaningful work in that handler floods
  // the main process. We rate-limit the busy-signal handler to one
  // pass every ~150 ms — past that the busy state is already on, the
  // scheduled timeout already exists, and there is nothing for further
  // move ticks to do.
  let busyTimer: NodeJS.Timeout | null = null;
  let lastBusyTickMs = 0;
  let isBusy = false;
  const setBusy = (busy: boolean): void => {
    if (busy === isBusy) return;
    isBusy = busy;
    if (!win.isDestroyed()) win.webContents.send(IPC.logsBusy, busy);
  };
  const markBusy = (): void => {
    const now = Date.now();
    if (isBusy && now - lastBusyTickMs < 150) return; // already busy + recent tick
    lastBusyTickMs = now;
    setBusy(true);
    if (busyTimer) clearTimeout(busyTimer);
    // 200 ms after the last gesture tick → resume live updates.
    busyTimer = setTimeout(() => setBusy(false), 200);
  };
  win.on('move', markBusy);
  win.on('will-resize', markBusy);
  win.on('resize', markBusy);
  win.on('closed', () => {
    if (busyTimer) clearTimeout(busyTimer);
  });
}

/**
 * V2 — Standalone Visualization window. Single-instance; the same
 * renderer bundle loads with `?visualization=1` so React mounts only
 * `VisualizationView` (the Cytoscape graph) instead of the full App.
 * Keeps the visualization off the main tab strip and gives it its own
 * OS window the user can move to a second monitor.
 */
function openVisualizationWindow(ownerWcId?: number): void {
  // Bind the popup to the project window that asked for it, the way
  // `openLogsWindow` does. Without this its IPC resolved to the default
  // session and it graphed the wrong project entirely.
  const ownerSession =
    (ownerWcId !== undefined ? sessionsByWc.get(ownerWcId) : undefined) ??
    defaultSession;
  if (visualizationWindow && !visualizationWindow.isDestroyed()) {
    // Re-point the singleton at whoever is asking now.
    popupSessionsByWc.set(visualizationWindow.webContents.id, ownerSession);
    visualizationWindow.show();
    visualizationWindow.focus();
    return;
  }
  const win = new BrowserWindow({
    ...WINDOW_ICON,
    width: 1280,
    height: 800,
    minWidth: 640,
    minHeight: 480,
    show: false,
    backgroundColor: windowBackgroundColor(),
    title: L().winVisualizationTitle,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  win.setMenu(null);
  win.on('ready-to-show', () => win.show());
  win.on('page-title-updated', (e) => e.preventDefault());
  popupSessionsByWc.set(win.webContents.id, ownerSession);
  win.on('closed', () => {
    popupSessionsByWc.delete(win.webContents.id);
    if (visualizationWindow === win) visualizationWindow = null;
  });
  // Mirror the main window's dev-tools lockdown.
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    const key = input.key.toLowerCase();
    const mod = input.control || input.meta;
    const isF12 = key === 'f12';
    const isCtrlShiftI = mod && input.shift && key === 'i';
    const isCtrlAltI = mod && input.alt && key === 'i';
    const isCtrlShiftJ = mod && input.shift && key === 'j';
    const isCtrlShiftC = mod && input.shift && key === 'c';
    if (isF12 || isCtrlShiftI || isCtrlAltI || isCtrlShiftJ || isCtrlShiftC) {
      e.preventDefault();
    }
  });
  win.webContents.on('devtools-opened', () => {
    win.webContents.closeDevTools();
  });
  if (process.env['ELECTRON_RENDERER_URL']) {
    void win.loadURL(process.env['ELECTRON_RENDERER_URL'] + '?visualization=1');
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'), {
      search: 'visualization=1',
    });
  }
  visualizationWindow = win;
  logger.log('info', 'main', 'Visualization window opened');
}

/**
 * V2 Faz 2 — Standalone Log File Analyzer window. Same renderer bundle
 * with `?loganalyzer=1` so React mounts `LogAnalyzerView` only. Keeps the
 * log-analysis surface off the main tab strip; single-instance.
 */
function openLogAnalyzerWindow(): void {
  if (logAnalyzerWindow && !logAnalyzerWindow.isDestroyed()) {
    logAnalyzerWindow.show();
    logAnalyzerWindow.focus();
    return;
  }
  const win = new BrowserWindow({
    ...WINDOW_ICON,
    width: 1280,
    height: 820,
    minWidth: 720,
    minHeight: 480,
    show: false,
    backgroundColor: windowBackgroundColor(),
    title: L().winLogAnalyzerTitle,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  win.setMenu(null);
  win.on('ready-to-show', () => win.show());
  win.on('page-title-updated', (e) => e.preventDefault());
  win.on('closed', () => {
    if (logAnalyzerWindow === win) logAnalyzerWindow = null;
  });
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    const key = input.key.toLowerCase();
    const mod = input.control || input.meta;
    const isF12 = key === 'f12';
    const isCtrlShiftI = mod && input.shift && key === 'i';
    const isCtrlAltI = mod && input.alt && key === 'i';
    const isCtrlShiftJ = mod && input.shift && key === 'j';
    const isCtrlShiftC = mod && input.shift && key === 'c';
    if (isF12 || isCtrlShiftI || isCtrlAltI || isCtrlShiftJ || isCtrlShiftC) {
      e.preventDefault();
    }
  });
  win.webContents.on('devtools-opened', () => {
    win.webContents.closeDevTools();
  });
  if (process.env['ELECTRON_RENDERER_URL']) {
    void win.loadURL(process.env['ELECTRON_RENDERER_URL'] + '?loganalyzer=1');
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'), {
      search: 'loganalyzer=1',
    });
  }
  logAnalyzerWindow = win;
  logger.log('info', 'main', 'Log Analyzer window opened');
}

/** Every flagged request, oldest first, paged under the query's 1000-row
 *  clamp — the export wants the whole table, not one page of it. */
function allLogThreats(db: ProjectDb): LogThreatsResult['rows'] {
  const PAGE = 1000;
  const rows: LogThreatsResult['rows'] = [];
  for (let offset = 0; ; offset += PAGE) {
    const page = db.queryLogThreats({ limit: PAGE, offset, sortBy: 'ts' });
    rows.push(...page.rows);
    if (page.rows.length < PAGE || rows.length >= page.total) break;
  }
  return rows.reverse();
}

/**
 * V2 Faz 2 — flatten the core analyzer's Map aggregates into the plain
 * arrays the DB ingest expects, then persist. Returns the import summary.
 */
function ingestLogResult(filePath: string, result: LogAnalysisResult): LogImportSummary {
  const fileName = basename(filePath);
  // Snapshot the URL aggregate ONCE. `urlStats` and `urlBots` below both
  // walked `result.urlStats.values()` independently, so two full-size
  // arrays existed alongside the still-live `result` — at the analyzer's
  // 500K-path cap that is a lot of main-thread heap for no reason.
  const urlAggregates = Array.from(result.urlStats.values());
  // The bot breakdown fans out to one row per (path, bot) pair, so it is
  // the term that actually scales. Fail with a clear message instead of
  // an OOM abort — the log export path 20 lines down already does this.
  let botRowEstimate = 0;
  for (const u of urlAggregates) botRowEstimate += u.botCounts.size;
  ensureHeapHeadroom(
    'log analysis ingest',
    urlAggregates.length * 256 + botRowEstimate * 128,
  );
  const payload: LogIngestInput = {
    file: {
      filePath,
      fileName,
      format: result.format,
      totalLines: result.totalLines,
      parsedLines: result.parsedLines,
      skippedLines: result.skippedLines,
      minTs: result.minTs,
      maxTs: result.maxTs,
    },
    urlStats: urlAggregates.map((u) => ({
      path: u.path,
      totalHits: u.totalHits,
      botHits: u.botHits,
      googlebotHits: u.googlebotHits,
      bingbotHits: u.bingbotHits,
      yandexbotHits: u.yandexbotHits,
      otherBotHits: u.otherBotHits,
      lastStatus: u.lastStatus,
      firstTs: u.firstTs,
      lastTs: u.lastTs,
    })),
    daily: Array.from(result.daily.entries()).map(([key, hits]) => {
      // Key is `${day}\t${bucket}` (tab-separated in log-analyzer.ts).
      const sp = key.indexOf('\t');
      return { day: key.slice(0, sp), bucket: key.slice(sp + 1), hits };
    }),
    status: Array.from(result.status.entries()).map(([status, v]) => ({
      status,
      count: v.count,
      botCount: v.botCount,
    })),
    bots: Array.from(result.bots.entries()).map(([bot, agg]) => ({
      bot,
      family: agg.family,
      hits: agg.hits,
      totalIps: agg.ips.size,
      verifiedIps: agg.verifiedIps,
      verifiable: agg.verifiable,
    })),
    urlBots: urlAggregates.flatMap((u) =>
      Array.from(u.botCounts.entries()).map(([bot, hits]) => ({ path: u.path, bot, hits })),
    ),
    threats: result.threats,
    threatsDropped: result.threatsDropped,
  };
  return getDb().ingestLogAnalysis(payload);
}

/**
 * V2 Faz 2 (item 12) — inject log-discovered URLs (paths the crawl never
 * reached) into the active crawl as fresh seeds. Reconstructs absolute
 * URLs from the project's base origin; no-op when no crawl is running.
 */
function seedDiscoveryUrls(limit: number): LogSeedDiscoveryResult {
  const db = getDb();
  let origin: string | null = null;
  const start = db.getMeta('lastStartUrl');
  if (start) {
    try {
      origin = new URL(start).origin;
    } catch {
      origin = null;
    }
  }
  if (!origin) {
    const sample = db.queryUrls({ category: 'internal:all', limit: 1, offset: 0 }).rows[0];
    if (sample?.url) {
      try {
        origin = new URL(sample.url).origin;
      } catch {
        origin = null;
      }
    }
  }
  if (!origin) {
    return { enqueued: 0, hasActiveCrawl: currentSession().activeCrawler?.isRunning === true, reason: 'no-base-origin' };
  }
  const discoveryCrawler = currentSession().activeCrawler;
  if (!discoveryCrawler || !discoveryCrawler.isRunning) {
    return { enqueued: 0, hasActiveCrawl: false, reason: 'no-active-crawl' };
  }
  const rows = getDb().getLogDiscovery(limit);
  let enqueued = 0;
  for (const r of rows) {
    if (discoveryCrawler.enqueueManual(origin + r.path)) enqueued++;
  }
  if (enqueued > 0) fireDataChanged();
  return { enqueued, hasActiveCrawl: true };
}

/** Latest provisioning state, replayed to windows that mount later. */
let lastInstallState: BrowserInstallState = { state: 'unknown', percent: null };

/** Push the browser-provisioning state to every open window. */
function broadcastInstallState(state: BrowserInstallState): void {
  lastInstallState = state;
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(IPC.browserInstallState, state);
  }
}

/**
 * V2 Faz 1 — Download the Chromium binaries JS rendering needs.
 *
 * Runs Playwright's own installer through our Electron binary in Node
 * mode, so it works on a machine with no Node, no npm and no terminal —
 * the previous `npx` spawn died with ENOENT on exactly those machines,
 * which is every stock macOS install. Progress is streamed to the
 * renderer's status bar; concurrent callers share one download.
 */
function runBrowserInstall(): Promise<boolean> {
  broadcastInstallState({ state: 'downloading', percent: null });
  return installChromiumBrowsers(
    (p) => broadcastInstallState({ state: 'downloading', percent: p.percent }),
    (line) => {
      // Playwright redraws its progress bar on every chunk — hundreds of
      // near-identical lines. The percentage already goes to the status
      // bar, so the log keeps only the milestones.
      if (line.startsWith('|')) return;
      logger.log('info', 'playwright-install', line);
    },
  ).then((res) => {
    if (res.ok) {
      logger.log('info', 'playwright-install', 'Browser install complete.');
      broadcastInstallState({ state: 'ready', percent: 100 });
      return true;
    }
    logger.log(
      'error',
      'playwright-install',
      `Browser install failed (${res.reason}): ${res.detail}`,
    );
    broadcastInstallState({ state: 'failed', percent: null, error: res.detail });
    return false;
  });
}

/**
 * Startup provisioning. When the installer's bundled browsers are
 * unusable (missing, or built for another CPU architecture) the download
 * starts on its own in the background — the user never has to find a
 * terminal. The crawl path can still trigger it on demand if the machine
 * was offline at launch.
 */
async function ensureBrowsersAtStartup(): Promise<void> {
  if (chromiumInstalled()) {
    logger.log('info', 'playwright', 'Chromium is present — JS rendering is ready.');
    broadcastInstallState({ state: 'ready', percent: 100 });
    return;
  }
  logger.log(
    'info',
    'playwright-install',
    'No usable Chromium found — starting background browser download.',
  );
  await runBrowserInstall();
}

/**
 * Mid-crawl fallback: JS rendering was requested but the browser is
 * missing. If a background install is already running we just wait for
 * it; otherwise we ask first, since this is a ~250 MB download the user
 * did not initiate. Returns true when the browser ends up ready.
 */
async function offerPlaywrightInstall(): Promise<boolean> {
  if (!installInProgress() && mainWindow) {
    const res = await dialog.showMessageBox(mainWindow, {
      type: 'question',
      title: L().dlgPlaywrightTitle,
      message: L().dlgPlaywrightMsg,
      detail: L().dlgPlaywrightDetail,
      buttons: [L().btnDownloadNow, L().btnSkipJsRender],
      defaultId: 0,
      cancelId: 1,
    });
    if (res.response !== 0) return false;
  }
  const ok = await runBrowserInstall();
  if (!ok && mainWindow) {
    dialog.showErrorBox(
      L().dlgBrowserInstallFailedTitle,
      L().msgBrowserInstallFailed,
    );
  }
  return ok;
}

function registerIpc(): void {
  registerHandle(IPC.appVersion, () => app.getVersion());
  // Native-copy fallback leg of the macOS Edit▸Copy round-trip: the
  // renderer calls this when no custom table selection consumed the
  // copy, so the stock behaviour (copy the DOM text selection / the
  // focused input's selection) still happens.
  registerHandle(IPC.editCopyNative, (e): void => {
    e.sender.copy();
  });

  // JS-rendering browser provisioning. `get` lets a freshly mounted
  // window catch up on a download that started before it opened;
  // `start` is the status bar's retry button.
  registerHandle(IPC.browserInstallGet, (): BrowserInstallState => lastInstallState);
  registerHandle(IPC.browserInstallStart, async (): Promise<BrowserInstallState> => {
    if (chromiumInstalled()) {
      broadcastInstallState({ state: 'ready', percent: 100 });
    } else {
      await runBrowserInstall();
    }
    return lastInstallState;
  });

  // MCP agent sessions (Issue #12) — the status-bar Agents indicator lists
  // the live headless sessions and can close one. Only headless sessions are
  // returned; the desktop window itself is not an "agent".
  registerHandle(IPC.agentsList, (): BridgeSessionInfo[] =>
    bridgeListSessions().filter((s) => s.kind === 'headless'),
  );
  registerHandle(
    IPC.agentsClose,
    async (_e, sessionId: string): Promise<{ ok: boolean }> => {
      const sess =
        typeof sessionId === 'string' ? headlessSessions.get(sessionId) : undefined;
      if (!sess) return { ok: false };
      await destroyHeadlessSession(sess);
      return { ok: true };
    },
  );

  // Live memory snapshot for the in-app monitor (status bar). Returns
  // process RSS / heap + system total/free + the active project's URL
  // count so the renderer can derive per-URL cost + capacity ceilings
  // (1M / 5M / 10M projection) without separate round-trips.
  // `urlsCrawled = 0` when no project is open — the renderer suppresses
  // the per-URL cost UI in that case.
  registerHandle(IPC.systemInfo, (): SystemInfo => {
    getDb();
    return {
      appVersion: app.getVersion(),
      electron: process.versions.electron ?? '',
      chromium: process.versions.chrome ?? '',
      node: process.versions.node,
      platform: `${process.platform} ${process.arch}`,
      cpuCount: cpus().length,
      uptimeSec: Math.round(process.uptime()),
      userDataPath: app.getPath('userData'),
      logsPath: app.getPath('logs'),
      storageModeActive: currentSession().storageModeActive,
    };
  });
  registerHandle(IPC.memoryStats, () => {
    const mu = process.memoryUsage();
    let urlsCrawled = 0;
    try {
      urlsCrawled = getDb().countUrls();
    } catch {
      // DB may be mid-truncate or closed — treat as 0 rather than throwing.
    }
    return {
      rss: mu.rss,
      heapUsed: mu.heapUsed,
      heapTotal: mu.heapTotal,
      external: mu.external,
      arrayBuffers: mu.arrayBuffers,
      systemTotal: totalmem(),
      // Available, not merely free — see system-memory.ts (macOS).
      systemFree: systemAvailableMemory(),
      urlsCrawled,
    };
  });

  // Renderer → main heartbeat carrying live input-lag (ms). Forwarded
  // to the active crawler so it can adaptively shrink its concurrency
  // when the renderer's main thread is starved. `ipcMain.on` (not
  // `handle`) because the renderer uses `send`-no-wait — this stays
  // off the synchronous IPC reply path entirely.
  ipcMain.on(IPC.rendererLagReport, (_e, lagMs: number) => {
    if (typeof lagMs === 'number' && Number.isFinite(lagMs)) {
      currentSession().activeCrawler?.reportRendererLag(lagMs);
      // Forward the same sample to the freeze-watchdog so a frozen
      // renderer surfaces in `debug.txt` even when no crawl is active.
      freezeWatchdog.reportRendererLag(lagMs);
    }
  });

  registerHandle(IPC.logsGetAll, (_e, ownerId?: number) => {
    const all = logger.getAll();
    // Scope to the requesting Logs window's owner (its own crawler entries +
    // app-global infra). No owner → full buffer (legacy / primary).
    if (typeof ownerId !== 'number') return all;
    return all.filter((e) => e.windowId === undefined || e.windowId === ownerId);
  });
  registerHandle(IPC.clipboardWriteText, (_e, text: unknown): boolean => {
    if (typeof text !== 'string') return false;
    try {
      clipboard.writeText(text);
      return true;
    } catch (err) {
      logger.log(
        'warn',
        'main',
        `clipboard write failed: ${err instanceof Error ? err.message : String(err)}`,
      );
      return false;
    }
  });

  registerHandle(IPC.logsClear, () => {
    logger.clearAll();
    logger.log('info', 'main', 'Log buffer cleared');
  });
  registerHandle(IPC.logsOpenWindow, () =>
    // Renderer button in a project window — own the Logs popup by that window.
    openLogsWindow(currentSession().logTag ?? mainWindow?.webContents.id ?? 0),
  );
  registerHandle(IPC.visualizationOpenWindow, (e) =>
    openVisualizationWindow(e.sender.id),
  );

  // ── V2 Faz 2 — Log File Analyzer IPC surface ───────────────────────
  registerHandle(IPC.logAnalyzerOpenWindow, () => openLogAnalyzerWindow());

  registerHandle(
    IPC.logAnalyze,
    async (e, input: LogAnalyzeInput): Promise<LogAnalyzeResult> => {
      // Resolve the file list: explicit `filePaths` (bulk) wins, then a single
      // `filePath`, then a multi-select picker.
      let filePaths =
        input?.filePaths && input.filePaths.length > 0
          ? input.filePaths
          : input?.filePath
            ? [input.filePath]
            : undefined;
      if (!filePaths) {
        const parent =
          BrowserWindow.fromWebContents(e.sender) ?? logAnalyzerWindow ?? mainWindow;
        if (!parent) {
          return { ok: false, error: 'No window available for the file picker.', imported: null, overview: null };
        }
        const res = await dialog.showOpenDialog(parent, {
          title: L().dlgOpenAccessLogTitle,
          properties: ['openFile', 'multiSelections'],
          filters: [
            {
              name: L().filterLogFiles,
              extensions: ['log', 'txt', 'gz', 'out', 'access'],
            },
            { name: L().filterAllFiles, extensions: ['*'] },
          ],
        });
        if (res.canceled || res.filePaths.length === 0) {
          return { ok: false, error: undefined, imported: null, overview: getDb().getLogOverview() };
        }
        filePaths = res.filePaths;
      }
      // Ingest each file in turn; one bad file must not abort the batch.
      const batch: LogImportSummary[] = [];
      const errors: Array<{ fileName: string; error: string }> = [];
      for (const filePath of filePaths) {
        try {
          const result = await analyzeLogFile(filePath, {
            format: input?.format ?? 'auto',
            customRegex: input?.customRegex,
            verifyBots: input?.verifyBots === true,
          });
          batch.push(ingestLogResult(filePath, result));
          if (result.urlCapHit) {
            logger.log('warn', 'main', `Log Analyzer: distinct-URL cap hit while ingesting ${basename(filePath)}; some long-tail URLs were dropped.`);
          }
          logger.log(
            'info',
            'main',
            `Log Analyzer ingested ${basename(filePath)} (${result.format}): ${result.parsedLines}/${result.totalLines} lines, ${result.bots.size} bot type(s), ${result.threats.length} suspicious request(s)${result.threatsDropped > 0 ? ` (+${result.threatsDropped} beyond the cap)` : ''}.`,
          );
        } catch (err) {
          const error = err instanceof Error ? err.message : String(err);
          logger.log('warn', 'main', `Log Analyzer failed on ${filePath}: ${error}`);
          errors.push({ fileName: basename(filePath), error });
        }
      }
      fireDataChanged();
      const overview = getDb().getLogOverview();
      if (batch.length === 0) {
        return {
          ok: false,
          error: errors[0]?.error ?? 'No log files could be ingested.',
          imported: null,
          batch: [],
          errors,
          overview,
        };
      }
      return {
        ok: true,
        imported: batch[0] ?? null,
        batch,
        errors: errors.length > 0 ? errors : undefined,
        overview,
      };
    },
  );

  registerHandle(IPC.logOverview, (): LogOverview => getDb().getLogOverview());
  registerHandle(
    IPC.logUrlStats,
    (_e, input: LogUrlStatsInput): LogUrlStatsResult => getDb().queryLogUrlStats(input),
  );
  registerHandle(IPC.logBots, (): LogBotRow[] => getDb().getLogBots());
  registerHandle(IPC.logStatus, (): LogStatusRow[] => getDb().getLogStatusDistribution());
  registerHandle(IPC.logTrend, (): LogTrendRow[] => getDb().getLogTrend());
  registerHandle(
    IPC.logCrawlBudget,
    (_e, limit?: number): LogCrawlBudgetRow[] => getDb().getLogCrawlBudget(limit ?? 200),
  );
  registerHandle(
    IPC.logOrphans,
    (_e, input: LogUrlStatsInput): LogUrlStatsResult =>
      getDb().queryLogUrlStats({ ...input, filter: 'orphans' }),
  );
  registerHandle(
    IPC.logDiscovery,
    (_e, limit?: number): LogDiscoveryRow[] => getDb().getLogDiscovery(limit ?? 500),
  );
  registerHandle(
    IPC.logSeedDiscovery,
    (_e, limit?: number): LogSeedDiscoveryResult => seedDiscoveryUrls(limit ?? 500),
  );
  registerHandle(
    IPC.logExport,
    async (e, input: LogExportInput): Promise<LogExportResult> => {
      const format = input?.format === 'csv' ? 'csv' : 'xlsx';
      let filePath = input?.filePath;
      if (!filePath) {
        const parent =
          BrowserWindow.fromWebContents(e.sender) ?? logAnalyzerWindow ?? mainWindow;
        if (!parent) return { filePath: '', bytesWritten: 0 };
        const res = await dialog.showSaveDialog(parent, {
          title: L().dlgExportLogAnalysisTitle,
          defaultPath: exportFileName('log-analysis', format),
          filters: [
            format === 'csv'
              ? { name: 'CSV', extensions: ['csv'] }
              : { name: L().filterExcelWorkbook, extensions: ['xlsx'] },
          ],
        });
        if (res.canceled || !res.filePath) return { filePath: '', bytesWritten: 0 };
        filePath = res.filePath;
      }
      const db = getDb();
      // Bounded but chunky: up to 250K+ small rows plus the workbook
      // buffer, all materialised at once. Verify the heap can absorb
      // it before starting — a clear error beats a V8 OOM abort.
      ensureHeapHeadroom('Log analysis export', 256 * 1024 * 1024);
      const tables: LogExportTables = {
        overview: db.getLogOverview(),
        urlStats: db.queryLogUrlStats({ limit: 100_000, offset: 0, sortBy: 'totalHits', filter: 'all' }).rows,
        orphans: db.queryLogUrlStats({ limit: 100_000, offset: 0, filter: 'orphans' }).rows,
        bots: db.getLogBots(),
        status: db.getLogStatusDistribution(),
        trend: db.getLogTrend(),
        crawlBudget: db.getLogCrawlBudget(5000),
        discovery: db.getLogDiscovery(50_000),
        threats: allLogThreats(db),
        threatIps: db.getLogThreatIps(100_000),
      };
      const { writeFileSync } = await import('node:fs');
      if (format === 'csv') {
        const csv = buildLogExportCsv(tables);
        writeFileSync(filePath, csv, 'utf8');
        return { filePath, bytesWritten: Buffer.byteLength(csv, 'utf8') };
      }
      const buf = buildLogExportXlsx(tables);
      writeFileSync(filePath, buf);
      return { filePath, bytesWritten: buf.length };
    },
  );
  registerHandle(IPC.logClear, (): void => {
    getDb().clearLogData();
    fireDataChanged();
    logger.log('info', 'main', 'Log Analyzer data cleared');
  });
  registerHandle(
    IPC.logThreats,
    (_e, input: LogThreatsInput): LogThreatsResult => getDb().queryLogThreats(input),
  );
  registerHandle(IPC.logThreatSummary, (): LogThreatSummary => getDb().getLogThreatSummary());
  registerHandle(
    IPC.logThreatIps,
    (_e, limit?: number): LogThreatIpRow[] => getDb().getLogThreatIps(limit ?? 25),
  );

  registerHandle(
    IPC.screenshotRead,
    async (_e, absolutePath: string): Promise<string | null> => {
      if (typeof absolutePath !== 'string' || absolutePath.length === 0) return null;
      // Resolve both the requested file AND the allowed root so `..`
      // traversal can't escape the sidecar. Without `path.resolve` the
      // naive startsWith() lets `<root>/../../../etc/passwd` pass.
      const resolved = resolvePath(absolutePath);
      const allowedRoots: string[] = [];
      const sess = currentSession();
      // Both sidecars: the document's own, and the working/scratch one —
      // rows captured before the project was ever saved point at the latter.
      for (const base of [sess.currentProjectPath, sess.scratchPath]) {
        if (base) allowedRoots.push(resolvePath(screenshotDirFor(base)));
      }
      // Append the separator so that `<root>` doesn't match `<root>2`.
      const safe = allowedRoots.some(
        (root) => resolved === root || resolved.startsWith(root + pathSep),
      );
      if (!safe) return null;
      // Only allow PNGs — extra defence in depth against the guard
      // returning unintended files if the roots set ever broadens.
      if (!resolved.toLowerCase().endsWith('.png')) return null;
      try {
        const buf = readFileSync(resolved);
        return `data:image/png;base64,${buf.toString('base64')}`;
      } catch {
        return null;
      }
    },
  );

  registerHandle(IPC.robotsValidate, (_e, text: string) =>
    validateRobotsTxt(typeof text === 'string' ? text : ''),
  );

  registerHandle(IPC.robotsTest, (_e, input: RobotsTestInput) =>
    testUrlAgainstRobots(input.url, input.userAgent, input.customRobots),
  );

  registerHandle(
    IPC.urlRewritePreview,
    (_e, input: UrlRewritePreviewInput): UrlRewritePreviewResult => {
      const errors: Array<{ pattern: string; error: string }> = [];
      const compiled = compileUrlRegexRewrites(input.urlRegexRewrites, (p, err) =>
        errors.push({ pattern: p, error: err }),
      );
      let result: string | null = null;
      let parseError: string | undefined;
      try {
        result = normalizeUrl(input.url, undefined, {
          stripWww: input.stripWww,
          forceHttps: input.forceHttps,
          lowercasePath: input.lowercasePath,
          sortQueryParams: input.sortQueryParams,
          collapseDuplicateSlashes: input.collapseDuplicateSlashes,
          trailingSlash: input.trailingSlash,
          keepQueryParams: input.keepQueryParams,
          regexRewrites: compiled,
        });
        if (result === null) parseError = 'URL failed to parse or rewrite produced an invalid URL';
      } catch (err) {
        parseError = err instanceof Error ? err.message : String(err);
      }
      return { result, regexErrors: errors, parseError };
    },
  );

  registerHandle(
    IPC.extractionPreview,
    async (_e, input: ExtractionPreviewInput): Promise<ExtractionPreviewResult> => {
      // Live preview of Custom Extraction rules against a single URL.
      // Mirrors the production crawler's parse pipeline (cheerio + the
      // shared `previewExtractionRules` helper) so what the user sees
      // here matches what would be stored per-URL after a full crawl.
      // The fetch is one-shot — no retry, no robots.txt, no rate
      // limiting; the user explicitly asked for this URL so we honour
      // it directly.
      const url = (input.url ?? '').trim();
      if (!url) {
        return { ok: false, error: 'URL is required' };
      }
      let parsed: URL;
      try {
        parsed = new URL(url);
      } catch {
        return { ok: false, error: 'Invalid URL' };
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { ok: false, error: 'Only http:// or https:// URLs are supported' };
      }

      const userAgent =
        (input.userAgent ?? '').trim() ||
        'FreeCrawl SEO Tool (extraction preview)';
      const acceptLanguage = (input.acceptLanguage ?? '').trim() || 'en';

      const controller = new AbortController();
      const timeoutMs = 15_000;
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const startedAt = Date.now();

      let response: Response | null = null;
      try {
        response = (await undiciFetch(parsed.href, {
          method: 'GET',
          redirect: 'follow',
          headers: {
            'User-Agent': userAgent,
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': acceptLanguage,
          },
          signal: controller.signal,
        })) as unknown as Response;
      } catch (err) {
        clearTimeout(timer);
        const msg = err instanceof Error ? err.message : String(err);
        return {
          ok: false,
          error: controller.signal.aborted
            ? `Fetch timed out after ${timeoutMs / 1000}s`
            : `Fetch failed: ${msg}`,
        };
      }
      clearTimeout(timer);

      const fetchMs = Date.now() - startedAt;
      const contentType = response.headers.get('content-type') ?? '';
      const finalUrl = response.url || parsed.href;

      let bodyText = '';
      try {
        bodyText = await response.text();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return {
          ok: false,
          statusCode: response.status,
          finalUrl,
          contentType,
          fetchMs,
          error: `Body read failed: ${msg}`,
        };
      }
      const byteSize = Buffer.byteLength(bodyText, 'utf8');

      const results = previewExtractionRules(bodyText, input.rules ?? []).map(
        (r) => ({
          name: r.name,
          value: r.value,
          ...(r.error !== undefined && { error: r.error }),
        }),
      );

      return {
        ok: true,
        statusCode: response.status,
        finalUrl,
        contentType,
        byteSize,
        fetchMs,
        results,
      };
    },
  );

  registerHandle(
    IPC.extractionRulesExport,
    async (
      _e,
      rules: CustomExtractionRule[],
    ): Promise<ExtractionRulesExportResult> => {
      if (!mainWindow) return { filePath: '', bytesWritten: 0 };
      const res = await dialog.showSaveDialog(mainWindow, {
        title: L().dlgExportExtractionRulesTitle,
        defaultPath: 'freecrawl-extraction-rules.json',
        filters: [{ name: 'JSON', extensions: ['json'] }],
      });
      if (res.canceled || !res.filePath) {
        return { filePath: '', bytesWritten: 0 };
      }
      // Versioned envelope — same pattern as prefsExportSettings so
      // future imports can detect schema drift without breaking on the
      // raw rule blob.
      const payload = {
        format: 'freecrawl/extraction-rules',
        version: 1,
        exportedAt: new Date().toISOString(),
        rules,
      };
      const json = JSON.stringify(payload, null, 2);
      writeFileSync(res.filePath, json, 'utf8');
      return {
        filePath: res.filePath,
        bytesWritten: Buffer.byteLength(json, 'utf8'),
      };
    },
  );

  registerHandle(
    IPC.extractionRulesImport,
    async (): Promise<ExtractionRulesImportResult> => {
      if (!mainWindow) {
        return { filePath: '', rules: [], skippedCount: 0 };
      }
      const res = await dialog.showOpenDialog(mainWindow, {
        title: L().dlgImportExtractionRulesTitle,
        properties: ['openFile'],
        filters: [{ name: 'JSON', extensions: ['json'] }],
      });
      if (res.canceled || res.filePaths.length === 0) {
        return { filePath: '', rules: [], skippedCount: 0 };
      }
      const filePath = res.filePaths[0]!;
      let raw: unknown;
      try {
        const text = readFileSync(filePath, 'utf8');
        raw = JSON.parse(text);
      } catch (err) {
        return {
          filePath: '',
          rules: [],
          skippedCount: 0,
          error: `Cannot parse JSON: ${(err as Error).message}`,
        };
      }
      // Accept either the wrapped envelope { rules: [...] } or a bare
      // array — bare arrays let users share rule snippets without the
      // boilerplate.
      const candidates: unknown[] = Array.isArray(raw)
        ? raw
        : raw &&
            typeof raw === 'object' &&
            Array.isArray((raw as { rules?: unknown }).rules)
          ? ((raw as { rules: unknown[] }).rules)
          : [];
      if (candidates.length === 0) {
        return {
          filePath: '',
          rules: [],
          skippedCount: 0,
          error: 'File does not contain a rules array.',
        };
      }
      const validTypes = new Set(['css', 'regex', 'xpath', 'jsonpath']);
      const validOutputs = new Set([
        'text',
        'attribute',
        'inner_html',
        'outer_html',
        'count',
        'regex_group',
      ]);
      const validMulti = new Set(['first', 'last', 'all', 'concat', 'count']);
      const accepted: CustomExtractionRule[] = [];
      let skippedCount = 0;
      for (const item of candidates) {
        if (!item || typeof item !== 'object') {
          skippedCount++;
          continue;
        }
        const o = item as Record<string, unknown>;
        if (
          typeof o['name'] !== 'string' ||
          typeof o['selector'] !== 'string' ||
          typeof o['type'] !== 'string' ||
          !validTypes.has(o['type']) ||
          typeof o['output'] !== 'string' ||
          !validOutputs.has(o['output'] as string) ||
          typeof o['multi'] !== 'string' ||
          !validMulti.has(o['multi'] as string)
        ) {
          skippedCount++;
          continue;
        }
        // Hard cap at 10 to match the in-app limit; everything past the
        // cap is reported as skipped so the user knows truncation happened.
        if (accepted.length >= 10) {
          skippedCount++;
          continue;
        }
        const rule: CustomExtractionRule = {
          name: o['name'] as string,
          type: o['type'] as CustomExtractionRule['type'],
          selector: o['selector'] as string,
          output: o['output'] as CustomExtractionRule['output'],
          multi: o['multi'] as CustomExtractionRule['multi'],
        };
        if (typeof o['attribute'] === 'string') {
          rule.attribute = o['attribute'];
        }
        accepted.push(rule);
      }
      return { filePath, rules: accepted, skippedCount };
    },
  );

  registerHandle(
    IPC.sitemapValidate,
    async (_e, input: SitemapValidateInput): Promise<SitemapValidateResult> => {
      const ac = new AbortController();
      const timeout = setTimeout(() => ac.abort(), 30_000);
      try {
        const ua = input.userAgent || DEFAULT_CRAWL_CONFIG.userAgent;
        const result = await fetchSitemaps([input.url], {
          userAgent: ua,
          signal: ac.signal,
          timeoutMs: 30_000,
          maxUrls: 100_000,
          maxDepth: 3,
        });
        const lastmodSamples = result.entries
          .slice(0, 50)
          .map((e) => e.lastmod ?? '')
          .filter(Boolean)
          .slice(0, 10);
        const validation = validateSitemap({
          urlCount: result.entries.length,
          fileBytes: 0,
          lastmodSamples,
        });
        return {
          url: input.url,
          sitemapsTried: result.sitemapsTried,
          sitemapsParsed: result.sitemapsParsed,
          errors: result.errors,
          urlCount: result.entries.length,
          truncated: result.truncated,
          findings: validation.findings,
          lastmodSamples,
        };
      } finally {
        clearTimeout(timeout);
      }
    },
  );

  // Reports — every one of these is a SELECT-aggregate that benefits
  // from running off the main thread. Each handler routes through the
  // reader pool with a main-thread fallback so a worker crash doesn't
  // brick the Reports dialog.
  registerHandle(
    IPC.reportsPagesPerDirectory,
    (_e, input: PagesPerDirectoryInput) =>
      callReaderOrFallback(
        'getPagesPerDirectory',
        [{ depth: input.depth, limit: input.limit }],
        () => getDb().getPagesPerDirectory({ depth: input.depth, limit: input.limit }),
      ),
  );

  registerHandle(IPC.reportsStatusCodeHistogram, () =>
    callReaderOrFallback('getStatusCodeHistogram', [], () =>
      getDb().getStatusCodeHistogram(),
    ),
  );

  registerHandle(IPC.reportsIndexabilityDistribution, () =>
    callReaderOrFallback('getIndexabilityDistribution', [], () =>
      getDb().getIndexabilityDistribution(),
    ),
  );

  registerHandle(IPC.reportsContentKindDistribution, () =>
    callReaderOrFallback('getContentKindDistribution', [], () =>
      getDb().getContentKindDistribution(),
    ),
  );

  registerHandle(IPC.reportsDepthHistogram, () =>
    callReaderOrFallback('getDepthHistogram', [], () => getDb().getDepthHistogram()),
  );

  registerHandle(IPC.reportsResponseTimeHistogram, () =>
    callReaderOrFallback('getResponseTimeHistogram', [], () =>
      getDb().getResponseTimeHistogram(),
    ),
  );

  registerHandle(
    IPC.reportsTopUrls,
    (_e, input: TopUrlsInput): Promise<TopUrlsRow[]> => {
      const limit = Math.min(500, Math.max(1, input.limit ?? 25));
      const column =
        input.metric === 'response-time'
          ? 'response_time_ms'
          : input.metric === 'inlinks'
            ? 'inlinks'
            : input.metric === 'outlinks'
              ? 'outlinks'
              : input.metric === 'depth'
                ? 'depth'
                : 'content_length';
      const direction = input.direction === 'asc' ? 'asc' : 'desc';
      return callReaderOrFallback<TopUrlsRow[]>(
        'topUrlsBy',
        [column, limit, direction],
        () => getDb().topUrlsBy(column, limit, direction),
      );
    },
  );

  registerHandle(
    IPC.reportsPagesOverLinkLimit,
    (_e, input: PagesOverLinkLimitInput): Promise<TopUrlsRow[]> => {
      const threshold = Math.max(0, Math.floor(Number(input.threshold) || 0));
      const limit = Math.min(5000, Math.max(1, input.limit ?? 500));
      return callReaderOrFallback<TopUrlsRow[]>(
        'pagesOverLinkLimit',
        [threshold, limit],
        () => getDb().pagesOverLinkLimit(threshold, limit),
      );
    },
  );

  registerHandle(
    IPC.reportsExternalDomainHealth,
    (_e, limit: number | undefined): Promise<ExternalDomainHealthRow[]> =>
      callReaderOrFallback<ExternalDomainHealthRow[]>(
        'externalDomainHealth',
        [limit ?? 100],
        () => getDb().externalDomainHealth(limit ?? 100),
      ),
  );

  registerHandle(IPC.reportsAnalyticsCoverage, () =>
    callReaderOrFallback<AnalyticsCoverageRow[]>('analyticsCoverage', [], () =>
      getDb().analyticsCoverage(),
    ),
  );

  registerHandle(IPC.reportsLinkPositions, () =>
    callReaderOrFallback<LinkPositionRow[]>('linkPositionBreakdown', [], () =>
      getDb().linkPositionBreakdown(),
    ),
  );

  registerHandle(
    IPC.reportsImageWeightPerPage,
    (_e, limit: number | undefined): Promise<ImageWeightRow[]> =>
      callReaderOrFallback<ImageWeightRow[]>(
        'imageWeightPerPage',
        [limit ?? 25],
        () => getDb().imageWeightPerPage(limit ?? 25),
      ),
  );

  registerHandle(IPC.reportsInlinksHistogram, () =>
    callReaderOrFallback<BucketHistogramRow[]>('inlinksHistogram', [], () =>
      getDb().inlinksHistogram(),
    ),
  );

  registerHandle(IPC.reportsWordCountHistogram, () =>
    callReaderOrFallback<BucketHistogramRow[]>('wordCountHistogram', [], () =>
      getDb().wordCountHistogram(),
    ),
  );

  registerHandle(IPC.reportsUrlLengthHistogram, () =>
    callReaderOrFallback<BucketHistogramRow[]>('urlLengthHistogram', [], () =>
      getDb().urlLengthHistogram(),
    ),
  );

  registerHandle(
    IPC.reportsWordCountPerDirectory,
    (_e, input: WordCountPerDirectoryInput): Promise<WordCountPerDirectoryRow[]> =>
      callReaderOrFallback<WordCountPerDirectoryRow[]>(
        'wordCountPerDirectory',
        [{ depth: input.depth, limit: input.limit }],
        () =>
          getDb().wordCountPerDirectory({ depth: input.depth, limit: input.limit }),
      ),
  );

  registerHandle(
    IPC.reportsSitemapOrphans,
    (_e, limit?: number): Promise<SitemapOrphanRow[]> =>
      callReaderOrFallback<SitemapOrphanRow[]>(
        'sitemapOrphans',
        [limit ?? 1000],
        () => getDb().sitemapOrphans(limit ?? 1000),
      ),
  );

  registerHandle(
    IPC.reportsOrphanCrossSource,
    (_e, limit?: number): Promise<OrphanCrossSourceRow[]> => {
      // Scoped to the project's selected accounts — the cross-source
      // joins are only 1:1 when pinned to one GSC + one GA4 account and
      // one Metrica counter.
      const args: [number, string, string, string] = [
        limit ?? 1000,
        resolveGoogleAccount('gsc'),
        resolveGoogleAccount('ga4'),
        resolveMetricaSettings().counterId,
      ];
      return callReaderOrFallback<OrphanCrossSourceRow[]>(
        'orphanPagesCrossSource',
        args,
        () => getDb().orphanPagesCrossSource(...args),
      );
    },
  );

  registerHandle(IPC.reportsServerHeaders, () =>
    callReaderOrFallback<ServerHeaderRow[]>('serverHeaderBreakdown', [], () =>
      getDb().serverHeaderBreakdown(),
    ),
  );

  // Top Words — pull the title+meta+H1 corpus from the active DB then
  // aggregate via core's `aggregateTopWords` (kept in core because the
  // db package isn't allowed to depend on core per the monorepo
  // dependency graph). The aggregation itself is sync + cheap; the corpus
  // is now streamed (`seoTextCorpus` yields), so neither half holds the
  // whole table in memory and the main thread stays usable.
  registerHandle(
    IPC.reportsTopWords,
    (_e, input: TopWordsInput): Promise<TopWordsRow[]> => computeTopWords(input),
  );

  registerHandle(
    IPC.reportsMobileParity,
    (_e, limit?: number): Promise<TopUrlsRow[]> => {
      const n = Math.min(5000, Math.max(1, limit ?? 500));
      return callReaderOrFallback<TopUrlsRow[]>(
        'mobileParityReport',
        [n],
        () => getDb().mobileParityReport(n),
      );
    },
  );

  registerHandle(
    IPC.prefsExportSettings,
    async (_e, input: SettingsExportInput): Promise<SettingsExportResult> => {
      let filePath = input.filePath ?? '';
      if (!filePath) {
        if (!mainWindow) return { filePath: '', bytesWritten: 0 };
        const res = await dialog.showSaveDialog(mainWindow, {
          title: L().dlgExportSettingsTitle,
          defaultPath: 'freecrawl-settings.json',
          filters: [{ name: 'JSON', extensions: ['json'] }],
        });
        if (res.canceled || !res.filePath) return { filePath: '', bytesWritten: 0 };
        filePath = res.filePath;
      }
      const payload = {
        // Lightweight envelope — version + timestamp lets future imports
        // detect schema drift without breaking on the raw config blob.
        format: 'freecrawl/settings',
        version: 1,
        exportedAt: new Date().toISOString(),
        // Strip credentials — this file is meant to be shared with a
        // colleague. Import tolerates the blanked fields.
        config: redactConfigSecrets(input.config),
      };
      const json = JSON.stringify(payload, null, 2);
      writeFileSync(filePath, json, 'utf8');
      return { filePath, bytesWritten: Buffer.byteLength(json, 'utf8') };
    },
  );

  registerHandle(
    IPC.prefsImportSettings,
    async (): Promise<SettingsImportResult> => {
      if (!mainWindow) return { filePath: '', config: null, unknownFields: [] };
      const res = await dialog.showOpenDialog(mainWindow, {
        title: L().dlgImportSettingsTitle,
        properties: ['openFile'],
        filters: [{ name: 'JSON', extensions: ['json'] }],
      });
      if (res.canceled || res.filePaths.length === 0) {
        return { filePath: '', config: null, unknownFields: [] };
      }
      const filePath = res.filePaths[0]!;
      let raw: unknown;
      try {
        const text = readFileSync(filePath, 'utf8');
        raw = JSON.parse(text);
      } catch (err) {
        dialog.showErrorBox(
          L().dlgImportFailedTitle,
          L().msgImportCannotParseJson.replace('{error}', (err as Error).message),
        );
        return { filePath: '', config: null, unknownFields: [] };
      }
      // Accept both the wrapped envelope and a bare CrawlConfig object —
      // bare objects are useful for hand-edited setting fragments.
      const config =
        raw && typeof raw === 'object' && 'config' in (raw as Record<string, unknown>)
          ? ((raw as { config: unknown }).config as Record<string, unknown>)
          : (raw as Record<string, unknown>);
      if (!config || typeof config !== 'object') {
        dialog.showErrorBox(
          L().dlgImportFailedTitle,
          L().dlgImportFailedNoSettingsMsg,
        );
        return { filePath: '', config: null, unknownFields: [] };
      }
      const knownKeys = new Set(Object.keys(DEFAULT_CRAWL_CONFIG));
      const unknownFields = Object.keys(config).filter((k) => !knownKeys.has(k));
      return { filePath, config, unknownFields };
    },
  );

  // V1 Faz 6 — Scheduled crawl IPC. One schedule per project, stored
  // app-level under the `schedules` prefs key keyed by project path.
  registerHandle(IPC.scheduleGet, () => {
    return getSchedule(schedulerStore, currentSession().currentProjectPath);
  });
  registerHandle(IPC.scheduleSet, (_e, spec: ScheduleSpec | null) => {
    return setSchedule(schedulerStore, currentSession().currentProjectPath, spec);
  });
  // "Run Now" — the scheduled crawl, fired by hand. Same config and
  // after-crawl actions as a timed fire (crawlerStartedByScheduler), but the
  // regular cadence is left alone.
  registerHandle(IPC.scheduleRunNow, async (): Promise<ScheduleRunNowResult> => {
    const s = currentSession();
    const projectPath = s.currentProjectPath;
    if (!projectPath) return { ok: false, reason: 'no-project' };
    if (!getSchedule(schedulerStore, projectPath)) return { ok: false, reason: 'no-schedule' };
    if (s.activeCrawler) return { ok: false, reason: 'busy' };
    const cfg = s.lastCrawlConfig;
    if (!cfg || !crawlController) return { ok: false, reason: 'no-config' };
    const entry = claimNow(schedulerStore, projectPath);
    if (!entry) return { ok: false, reason: 'no-schedule' };
    logger.log('info', 'scheduler', `Scheduled crawl started by hand (Run Now): ${cfg.startUrl}`);
    s.crawlerStartedByScheduler = true;
    void launchScheduledCrawl(s, cfg);
    return { ok: true, entry };
  });

  // V1 Faz 9 — directory picker for Settings → Storage. Returns the chosen
  // absolute path, or null if the user cancelled.
  registerHandle(
    IPC.pickDirectory,
    async (
      _e,
      input?: { title?: string; defaultPath?: string },
    ): Promise<string | null> => {
      const win = dialogParent();
      if (!win) return null;
      const res = await dialog.showOpenDialog(win, {
        title: input?.title ?? L().dlgChooseFolderTitle,
        defaultPath: input?.defaultPath,
        properties: ['openDirectory', 'createDirectory'],
      });
      if (res.canceled || res.filePaths.length === 0) return null;
      return res.filePaths[0]!;
    },
  );

  // V1 Faz 9 — resolved default project save dir. Returns the user's
  // configured `projectSaveDir` pref when set & non-empty, otherwise the
  // OS Documents folder. Used by Settings → Storage to display the active
  // value, and by `projectSaveAs` as the dialog's starting directory.
  registerHandle(IPC.defaultProjectDir, (): string => {
    loadPrefs();
    const raw = prefsCache['projectSaveDir'];
    if (typeof raw === 'string' && raw.trim().length > 0) return raw;
    return app.getPath('documents');
  });

  registerHandle(IPC.storageModeActive, (): 'disk' | 'ram' => {
    // Ensure the DB has been resolved at least once so the mode is set.
    getDb();
    return currentSession().storageModeActive;
  });

  // V1 Faz 7 — integration credential store. Secrets are encrypted at
  // rest with safeStorage; the renderer only ever sees the redacted
  // state map (secret values blanked, non-secret values round-tripped).
  registerHandle(IPC.integrationsGetAll, () => getIntegrationsState());
  registerHandle(
    IPC.integrationsSet,
    (_e, id: string, fields: Record<string, string>) => {
      // Pointing LanguageTool at a different server means a different set
      // of installed language modules — the cached list is now wrong.
      if (id === 'languagetool') clearSupportedLanguagesCache();
      return setIntegrationCredentials(id, fields);
    },
  );
  registerHandle(IPC.integrationsClear, (_e, id: string) => {
    if (id === 'languagetool') clearSupportedLanguagesCache();
    return clearIntegrationCredentials(id);
  });

  // Per-project, per-integration behaviour settings (date ranges, filter
  // options, "crawl new URLs"). Stored as a JSON blob in project_meta
  // under `integrationSettings:<id>` — separate from the encrypted,
  // app-global credential store above.
  registerHandle(IPC.integrationSettingsGet, (_e, id: string) =>
    readIntegrationSettings(id),
  );
  registerHandle(
    IPC.integrationSettingsSet,
    (_e, id: string, settings: Record<string, unknown>) =>
      writeIntegrationSettings(id, settings),
  );

  // V1 Faz 7 — Google PageSpeed Insights. `pagespeedQuery` lists the
  // crawled internal HTML pages joined with any stored audit results;
  // `pagespeedRun` audits a user-selected subset (the slow part — PSI
  // takes ~10–30 s per URL — so it streams `pagespeedProgress` events
  // and can be cancelled mid-run).
  registerHandle(
    IPC.pagespeedQuery,
    async (_e, input: PagespeedQueryInput): Promise<PagespeedQueryResult> => {
      const params = {
        limit: input.limit,
        offset: input.offset,
        search: input.search,
        filter: input.filter,
      };
      return callReaderOrFallback<PagespeedQueryResult>(
        'queryPagespeed',
        [params],
        () => getDb().queryPagespeed(params),
      );
    },
  );

  // Shared PSI batch orchestrator — driven by both the renderer's
  // `pagespeedRun` IPC (which awaits the result) and the MCP bridge's
  // non-blocking `pagespeed-run` action (which fires-and-forgets and
  // lets the agent poll `fetch-progress`). Updates the session's pagespeed
  // run snapshot throughout so the MCP poll surface reflects either path.
  async function runPagespeedJob(
    input: PagespeedRunInput,
  ): Promise<PagespeedRunResult> {
    // Bind the run to the calling window's session up front so the guard,
    // cancel flag and MCP snapshot are all this window's — not a global.
    const runSession = currentSession();
    const run = runSession.fetchRuns.pagespeed;
    if (run.active) {
      return { completed: 0, failed: 0, cancelled: true };
    }
    const urls = Array.from(
      new Set(
        (input.urls ?? []).filter(
          (u): u is string => typeof u === 'string' && u.length > 0,
        ),
      ),
    );
    if (urls.length === 0) {
      run.snapshot = {
        ...idleFetchSnapshot(),
        finishedAt: new Date().toISOString(),
      };
      return { completed: 0, failed: 0, cancelled: false };
    }
    const strategies: PagespeedStrategy[] =
      input.strategy === 'both' ? ['mobile', 'desktop'] : [input.strategy];
    const items: PagespeedBatchItem[] = [];
    for (const url of urls) {
      for (const strategy of strategies) items.push({ url, strategy });
    }
    const apiKeyRaw = resolveCredentials('pagespeed')['apiKey'];
    const apiKey =
      apiKeyRaw && apiKeyRaw.trim().length > 0 ? apiKeyRaw.trim() : undefined;

    run.active = true;
    run.cancelRequested = false;
    // Set synchronously (before the first await) so the MCP `pagespeed-run`
    // action can read an accurate snapshot right after kicking us off.
    run.snapshot = {
      ...idleFetchSnapshot(),
      running: true,
      total: items.length,
      startedAt: new Date().toISOString(),
    };
    // Pin writes to the window that started the run — a PSI run can last
    // minutes, and resolving `getDb()` per result would leak audits into a
    // different project if the user opens one mid-run. (`runSession` was
    // captured at the top for the same reason.)
    const runDb = runSession.getDb();
    logger.log(
      'info',
      'pagespeed',
      `run started — ${items.length} audit(s): ${urls.length} URL(s) × ${strategies.length} strategy${
        apiKey ? ' (keyed)' : ' (keyless — low rate limit)'
      }`,
    );
    try {
      const result = await runPagespeedBatch({
        items,
        apiKey,
        isCancelled: () => run.cancelRequested,
        onResult: (url, strategy, metrics) => {
          try {
            runDb.upsertPagespeedResult(url, strategy, metrics);
          } catch (err) {
            logger.log(
              'error',
              'pagespeed',
              `DB write failed for ${url}: ${
                err instanceof Error ? err.message : String(err)
              }`,
            );
          }
          if (metrics.status === 'ok') run.snapshot.completed++;
          else run.snapshot.failed++;
        },
        onProgress: (done, total, currentUrl) => {
          run.snapshot.done = done;
          run.snapshot.total = total;
          run.snapshot.currentUrl = currentUrl;
          runSession.send(IPC.pagespeedProgress, {
            done,
            total,
            currentUrl,
            running: true,
          });
        },
      });
      run.snapshot = {
        ...run.snapshot,
        running: false,
        done: result.completed + result.failed,
        completed: result.completed,
        failed: result.failed,
        cancelled: result.cancelled,
        currentUrl: null,
        finishedAt: new Date().toISOString(),
      };
      runSession.send(IPC.pagespeedProgress, {
        done: result.completed + result.failed,
        total: items.length,
        currentUrl: null,
        running: false,
      });
      fireDataChanged(runSession);
      return result;
    } catch (err) {
      run.snapshot = {
        ...run.snapshot,
        running: false,
        currentUrl: null,
        finishedAt: new Date().toISOString(),
        error: err instanceof Error ? err.message : String(err),
      };
      throw err;
    } finally {
      run.active = false;
      run.cancelRequested = false;
    }
  }

  registerHandle(
    IPC.pagespeedRun,
    async (_e, input: PagespeedRunInput): Promise<PagespeedRunResult> =>
      runPagespeedJob(input),
  );

  registerHandle(IPC.pagespeedCancel, () => {
    const run = currentSession().fetchRuns.pagespeed;
    if (run.active) {
      run.cancelRequested = true;
      logger.log('info', 'pagespeed', 'run cancellation requested');
    }
  });

  // ---- Chrome UX Report (CrUX) — real-user field metrics ----
  registerHandle(
    IPC.cruxQuery,
    async (_e, input: CruxQueryInput): Promise<CruxQueryResult> => {
      const params = {
        limit: input.limit,
        offset: input.offset,
        search: input.search,
        filter: input.filter,
      };
      return callReaderOrFallback<CruxQueryResult>(
        'queryCrux',
        [params],
        () => getDb().queryCrux(params),
      );
    },
  );

  // Shared CrUX batch orchestrator — driven by both the renderer's
  // `cruxRun` IPC and the MCP bridge's `crux-run` action. Mirrors
  // `runPagespeedJob`; updates the session's crux run snapshot throughout.
  async function runCruxJob(input: CruxRunInput): Promise<CruxRunResult> {
    const runSession = currentSession();
    const run = runSession.fetchRuns.crux;
    if (run.active) {
      return { completed: 0, failed: 0, cancelled: true };
    }
    const urls = Array.from(
      new Set(
        (input.urls ?? []).filter(
          (u): u is string => typeof u === 'string' && u.length > 0,
        ),
      ),
    );
    if (urls.length === 0) {
      run.snapshot = {
        ...idleFetchSnapshot(),
        finishedAt: new Date().toISOString(),
      };
      return { completed: 0, failed: 0, cancelled: false };
    }
    const formFactors: CruxFormFactor[] =
      input.formFactor === 'both'
        ? ['phone', 'desktop']
        : [input.formFactor];
    const items: CruxBatchItem[] = [];
    for (const url of urls) {
      for (const formFactor of formFactors) items.push({ url, formFactor });
    }
    const apiKeyRaw = resolveCredentials('crux')['apiKey'];
    const apiKey =
      apiKeyRaw && apiKeyRaw.trim().length > 0 ? apiKeyRaw.trim() : '';
    if (!apiKey) {
      // CrUX has no keyless mode — surface a clear failure instead of a
      // batch of 400s.
      run.snapshot = {
        ...idleFetchSnapshot(),
        finishedAt: new Date().toISOString(),
        error: 'No CrUX API key configured (Settings → Integrations → Chrome UX Report).',
      };
      logger.log(
        'warn',
        'crux',
        'run aborted — no API key (Settings → Integrations → Chrome UX Report)',
      );
      return { completed: 0, failed: items.length, cancelled: false };
    }

    run.active = true;
    run.cancelRequested = false;
    run.snapshot = {
      ...idleFetchSnapshot(),
      running: true,
      total: items.length,
      startedAt: new Date().toISOString(),
    };
    const runDb = runSession.getDb();
    logger.log(
      'info',
      'crux',
      `run started — ${items.length} record(s): ${urls.length} URL(s) × ${formFactors.length} form factor`,
    );
    try {
      const result = await runCruxBatch({
        items,
        apiKey,
        isCancelled: () => run.cancelRequested,
        onResult: (url, formFactor, metrics) => {
          try {
            runDb.upsertCruxResult(url, formFactor, metrics);
          } catch (err) {
            logger.log(
              'error',
              'crux',
              `DB write failed for ${url}: ${
                err instanceof Error ? err.message : String(err)
              }`,
            );
          }
          if (metrics.status === 'ok') run.snapshot.completed++;
          else run.snapshot.failed++;
        },
        onProgress: (done, total, currentUrl) => {
          run.snapshot.done = done;
          run.snapshot.total = total;
          run.snapshot.currentUrl = currentUrl;
          runSession.send(IPC.cruxProgress, {
            done,
            total,
            currentUrl,
            running: true,
          });
        },
      });
      run.snapshot = {
        ...run.snapshot,
        running: false,
        done: result.completed + result.failed,
        completed: result.completed,
        failed: result.failed,
        cancelled: result.cancelled,
        currentUrl: null,
        finishedAt: new Date().toISOString(),
      };
      runSession.send(IPC.cruxProgress, {
        done: result.completed + result.failed,
        total: items.length,
        currentUrl: null,
        running: false,
      });
      fireDataChanged(runSession);
      return result;
    } catch (err) {
      run.snapshot = {
        ...run.snapshot,
        running: false,
        currentUrl: null,
        finishedAt: new Date().toISOString(),
        error: err instanceof Error ? err.message : String(err),
      };
      throw err;
    } finally {
      run.active = false;
      run.cancelRequested = false;
    }
  }

  registerHandle(
    IPC.cruxRun,
    async (_e, input: CruxRunInput): Promise<CruxRunResult> =>
      runCruxJob(input),
  );

  registerHandle(IPC.cruxCancel, () => {
    const run = currentSession().fetchRuns.crux;
    if (run.active) {
      run.cancelRequested = true;
      logger.log('info', 'crux', 'run cancellation requested');
    }
  });

  // ---- Spelling & Grammar (LanguageTool) ----
  registerHandle(
    IPC.spellingQuery,
    async (_e, input: SpellingQueryInput): Promise<SpellingQueryResult> => {
      const params = {
        limit: input.limit,
        offset: input.offset,
        search: input.search,
        filter: input.filter,
      };
      return callReaderOrFallback<SpellingQueryResult>(
        'querySpelling',
        [params],
        () => getDb().querySpelling(params),
      );
    },
  );

  registerHandle(
    IPC.spellingMatches,
    async (_e, url: string): Promise<SpellingMatchesResult | null> =>
      callReaderOrFallback<SpellingMatchesResult | null>(
        'getSpellingMatches',
        [url],
        () => getDb().getSpellingMatches(url),
      ),
  );

  // Which languages this endpoint can actually check — Settings lists
  // them in the language picker, and the checker validates every page
  // against the same list.
  registerHandle(
    IPC.spellingLanguages,
    async (): Promise<SpellingLanguageOption[]> => {
      const supported = await fetchSupportedLanguages(
        resolveSpellingEndpoint(),
      );
      return [...supported.options].sort((a, b) =>
        a.name.localeCompare(b.name),
      );
    },
  );

  /** Resolve the configured LanguageTool base URL. */
  function resolveSpellingEndpoint(): string {
    const endpointRaw = (
      resolveCredentials('languagetool')['endpoint'] ?? ''
    ).trim();
    return endpointRaw.length > 0 ? endpointRaw : PUBLIC_LT_ENDPOINT;
  }

  /**
   * Resolve the LanguageTool endpoint + credentials + user preferences.
   * Async because the endpoint's language list is fetched (and cached)
   * up front — every page's check is validated against it rather than
   * being handed to LanguageTool's `auto` detection, which answers with
   * the nearest supported language even when the page is in one it has
   * never heard of.
   */
  async function resolveSpellingOptions(): Promise<SpellingCheckOptions> {
    loadPrefs();
    // Pull the language model in parallel with the endpoint's language
    // list rather than making the batch's first page wait for it.
    warmLanguageDetector();
    // Likewise the offline dictionary used for languages LanguageTool has
    // no rules for. Warmed unconditionally: which pages need it is only
    // known once detection has run, and loading it is idempotent.
    warmLocalDictionary('tr');
    const creds = resolveCredentials('languagetool');
    const endpoint = resolveSpellingEndpoint();
    const level: SpellingLevel =
      prefsCache['spellingLevel'] === 'picky' ? 'picky' : 'default';
    const ignoreRaw = prefsCache['spellingIgnoreWords'];
    const ignoreWords = new Set<string>(
      (typeof ignoreRaw === 'string' ? ignoreRaw : '')
        .split(/[\s,;\n]+/)
        .map((w) => w.trim().toLowerCase())
        .filter((w) => w.length > 0),
    );
    const overrideRaw = prefsCache['spellingLanguage'];
    const languageOverride =
      typeof overrideRaw === 'string' && overrideRaw.trim().length > 0
        ? overrideRaw.trim()
        : undefined;
    return {
      endpoint,
      username: (creds['username'] ?? '').trim() || undefined,
      apiKey: (creds['apiKey'] ?? '').trim() || undefined,
      level,
      ignoreWords,
      supported: await fetchSupportedLanguages(endpoint),
      languageOverride,
    };
  }

  /**
   * Resolve one page's prose for the checker. Prefers the crawl-time raw
   * HTML snapshot (`url_sources.body`); when body snapshots were disabled
   * the page is re-fetched once over HTTP. Either way the HTML is reduced
   * to prose (chrome, script/style and code blocks stripped) before it
   * leaves the machine.
   */
  async function loadSpellingPage(
    db: ProjectDb,
    url: string,
  ): Promise<{ text: string | null; lang: string | null }> {
    const stored = db.getUrlBodyAndLang(url);
    const lang = stored?.lang ?? null;
    if (stored?.body && stored.body.length > 0) {
      return { text: extractProseText(stored.body), lang };
    }
    try {
      const res = await undiciFetch(url, {
        signal: AbortSignal.timeout(30_000),
        headers: { Accept: 'text/html,application/xhtml+xml' },
      });
      if (!res.ok) return { text: null, lang };
      const html = await res.text();
      return { text: extractProseText(html), lang };
    } catch {
      return { text: null, lang };
    }
  }

  // Shared LanguageTool batch orchestrator — driven by both the renderer's
  // `spellingRun` IPC and the MCP bridge's `spelling-run` action.
  async function runSpellingJob(
    input: SpellingRunInput,
  ): Promise<SpellingRunResult> {
    const runSession = currentSession();
    const run = runSession.fetchRuns.spelling;
    if (run.active) {
      return { completed: 0, failed: 0, unsupported: 0, cancelled: true };
    }
    const urls = Array.from(
      new Set(
        (input.urls ?? []).filter(
          (u): u is string => typeof u === 'string' && u.length > 0,
        ),
      ),
    );
    if (urls.length === 0) {
      run.snapshot = {
        ...idleFetchSnapshot(),
        finishedAt: new Date().toISOString(),
      };
      return { completed: 0, failed: 0, unsupported: 0, cancelled: false };
    }

    const check = await resolveSpellingOptions();
    run.active = true;
    run.cancelRequested = false;
    run.snapshot = {
      ...idleFetchSnapshot(),
      running: true,
      total: urls.length,
      startedAt: new Date().toISOString(),
    };
    const runDb = runSession.getDb();
    logger.log(
      'info',
      'languagetool',
      `run started — ${urls.length} page(s) against ${check.endpoint} (level: ${check.level}, ${
        check.ignoreWords.size
      } ignored word(s), language: ${
        check.languageOverride ?? 'auto-detected locally'
      }, ${check.supported.primaries.size} supported)`,
    );
    try {
      const result = await runSpellingBatch({
        urls,
        check,
        loadPage: (url) => loadSpellingPage(runDb, url),
        isCancelled: () => run.cancelRequested,
        onResult: (url, r) => {
          try {
            runDb.upsertSpellingResult(url, r);
          } catch (err) {
            logger.log(
              'error',
              'languagetool',
              `DB write failed for ${url}: ${
                err instanceof Error ? err.message : String(err)
              }`,
            );
          }
          if (r.status === 'ok') run.snapshot.completed++;
          else run.snapshot.failed++;
        },
        onProgress: (done, total, currentUrl) => {
          run.snapshot.done = done;
          run.snapshot.total = total;
          run.snapshot.currentUrl = currentUrl;
          runSession.send(IPC.spellingProgress, {
            done,
            total,
            currentUrl,
            running: true,
          });
        },
      });
      run.snapshot = {
        ...run.snapshot,
        running: false,
        done: result.completed + result.failed,
        completed: result.completed,
        failed: result.failed,
        cancelled: result.cancelled,
        currentUrl: null,
        finishedAt: new Date().toISOString(),
      };
      runSession.send(IPC.spellingProgress, {
        done: result.completed + result.failed,
        total: urls.length,
        currentUrl: null,
        running: false,
      });
      fireDataChanged(runSession);
      return result;
    } catch (err) {
      run.snapshot = {
        ...run.snapshot,
        running: false,
        currentUrl: null,
        finishedAt: new Date().toISOString(),
        error: err instanceof Error ? err.message : String(err),
      };
      throw err;
    } finally {
      run.active = false;
      run.cancelRequested = false;
    }
  }

  registerHandle(
    IPC.spellingRun,
    async (_e, input: SpellingRunInput): Promise<SpellingRunResult> =>
      runSpellingJob(input),
  );

  registerHandle(IPC.spellingCancel, () => {
    const run = currentSession().fetchRuns.spelling;
    if (run.active) {
      run.cancelRequested = true;
      logger.log('info', 'languagetool', 'run cancellation requested');
    }
  });

  // V1 Faz 7 — Google OAuth keystone. The interactive consent flow runs
  // entirely in the main process (loopback HTTP server + system
  // browser); the renderer only ever sees the redacted GoogleAuthState.
  registerHandle(
    IPC.googleAuthStatus,
    (_e, id: string): GoogleAuthState => getAuthState(id),
  );
  registerHandle(
    IPC.googleAuthStart,
    async (_e, id: string): Promise<GoogleAuthResult> => {
      try {
        const state = await startAuth(id);
        return { ok: true, error: null, state };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
          state: getAuthState(id),
        };
      }
    },
  );
  registerHandle(
    IPC.googleAuthRevoke,
    (_e, id: string, accountId?: string): Promise<GoogleAuthState> =>
      revokeAuth(id, accountId),
  );

  // V1 Faz 7 — Google Search Console. `gscFetch` pulls per-page metrics
  // for a date range and wholesale-replaces the stored snapshot;
  // `gscQuery` lists crawled pages joined with that data.
  registerHandle(
    IPC.gscListSites,
    async (_e, accountId?: string): Promise<GscListSitesResult> => {
      try {
        const account = resolveGoogleAccount('gsc', accountId);
        return { ok: true, error: null, sites: await listSites(account) };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
          sites: [],
        };
      }
    },
  );
  registerHandle(
    IPC.googleAccountsList,
    (_e, integrationId: string): GoogleAccount[] => listAccounts(integrationId),
  );
  registerHandle(
    IPC.gscFetch,
    async (_e, input: GscFetchInput): Promise<GscFetchResult> => {
      if (!input.property) {
        return {
          ok: false,
          error: 'No Search Console property selected.',
          rowCount: 0,
          meta: null,
        };
      }
      // The date range + dimension filters + row cap come from the stored
      // per-project GSC settings (Settings → Integrations). Persist the
      // property the user pulled from so it's remembered next session.
      const settings = resolveGscSettings();
      const accountId = resolveGoogleAccount('gsc', input.accountId);
      writeIntegrationSettings('gsc', { property: input.property, accountId });
      const { startDate, endDate } = resolveGscDateRange(settings);
      const queryOpts = buildGscQueryOptions(settings);
      // Pin the DB + session to the project active when the pull started.
      const runDb = getDb();
      const runSession = currentSession();
      try {
        const rows = await querySearchAnalytics(
          input.property,
          startDate,
          endDate,
          queryOpts,
          accountId,
        );
        const fetchedAt = new Date().toISOString();
        runDb.replaceGscResults(rows, fetchedAt, accountId);
        const meta: GscFetchMeta = {
          property: input.property,
          startDate,
          endDate,
          fetchedAt,
          rowCount: rows.length,
        };
        runDb.setMeta(googleMetaKey('gscFetchMeta', accountId), JSON.stringify(meta));
        fireDataChanged();
        logger.log(
          'info',
          'gsc',
          `Search Console pull stored — ${rows.length} page row(s)`,
        );
        // How many GSC URLs are missing from the crawl — the candidates
        // for "Crawl New URLs Discovered In Google Search Console".
        const orphans = runDb.gscOrphanUrls({
          matchSlash: settings.matchSlash,
          matchCase: settings.matchCase,
          accountId,
        });
        let queuedNewUrls = 0;
        if (settings.crawlNewUrls && orphans.length > 0) {
          await launchRespider(runSession, orphans);
          queuedNewUrls = orphans.length;
          logger.log(
            'info',
            'gsc',
            `Crawling ${orphans.length} new URL(s) discovered in Search Console`,
          );
        }
        return {
          ok: true,
          error: null,
          rowCount: rows.length,
          meta,
          newUrlCount: orphans.length,
          queuedNewUrls,
        };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
          rowCount: 0,
          meta: null,
        };
      }
    },
  );
  registerHandle(
    IPC.gscCrawlNewUrls,
    async (): Promise<GscCrawlNewUrlsResult> => {
      const settings = resolveGscSettings();
      const runSession = currentSession();
      try {
        const orphans = getDb().gscOrphanUrls({
          matchSlash: settings.matchSlash,
          matchCase: settings.matchCase,
          accountId: resolveGoogleAccount('gsc'),
        });
        const hasActiveCrawl = runSession.activeCrawler?.isRunning === true;
        if (orphans.length > 0) await launchRespider(runSession, orphans);
        return {
          ok: true,
          error: null,
          candidateCount: orphans.length,
          queued: orphans.length,
          hasActiveCrawl,
        };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
          candidateCount: 0,
          queued: 0,
          hasActiveCrawl: false,
        };
      }
    },
  );
  registerHandle(
    IPC.gscQuery,
    async (_e, input: GscQueryInput): Promise<GscQueryResult> => {
      const accountId = resolveGoogleAccount('gsc', input.accountId);
      // Same URL-matching options the orphan/fetch path uses, so the table
      // join attaches GSC data to slash/case variants consistently.
      const gscSettings = resolveGscSettings();
      const params = {
        limit: input.limit,
        offset: input.offset,
        search: input.search,
        filter: input.filter,
        accountId,
        matchSlash: gscSettings.matchSlash,
        matchCase: gscSettings.matchCase,
      };
      const result = await callReaderOrFallback<{
        rows: GscQueryResult['rows'];
        total: number;
      }>('queryGsc', [params], () => getDb().queryGsc(params));
      let meta: GscFetchMeta | null = null;
      try {
        const raw = getDb().getMeta(googleMetaKey('gscFetchMeta', accountId));
        if (raw) meta = JSON.parse(raw) as GscFetchMeta;
      } catch {
        /* no / corrupt meta — render without the context line */
      }
      return { rows: result.rows, total: result.total, meta };
    },
  );

  // V1 Faz 7 — Google Analytics 4. Same shape as GSC: list properties,
  // fetch a date-range snapshot, query crawled pages joined with the
  // stored data. Auth runs through the shared OAuth keystone.
  registerHandle(
    IPC.ga4ListProperties,
    async (_e, accountId?: string): Promise<Ga4ListPropertiesResult> => {
      try {
        const account = resolveGoogleAccount('ga4', accountId);
        return {
          ok: true,
          error: null,
          properties: await ga4ListProperties(account),
        };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
          properties: [],
        };
      }
    },
  );
  registerHandle(
    IPC.ga4Fetch,
    async (_e, input: Ga4FetchInput): Promise<Ga4FetchResult> => {
      if (!input.property) {
        return {
          ok: false,
          error: 'No GA4 property selected.',
          rowCount: 0,
          meta: null,
        };
      }
      // GA4 data is near-realtime — end the range at today.
      const isoDate = (d: Date): string => d.toISOString().slice(0, 10);
      const end = new Date();
      const start = new Date(end.getTime() - (input.days - 1) * 86_400_000);
      const startDate = isoDate(start);
      const endDate = isoDate(end);
      const runDb = getDb();
      const accountId = resolveGoogleAccount('ga4', input.accountId);
      writeIntegrationSettings('ga4', {
        accountId,
        property: input.property,
        propertyName: input.propertyName || input.property,
        days: input.days,
      });
      try {
        const rows = await ga4RunReport(
          input.property,
          startDate,
          endDate,
          accountId,
        );
        const fetchedAt = new Date().toISOString();
        runDb.replaceGa4Results(rows, fetchedAt, accountId);
        const meta: Ga4FetchMeta = {
          property: input.property,
          propertyName: input.propertyName || input.property,
          startDate,
          endDate,
          fetchedAt,
          rowCount: rows.length,
        };
        runDb.setMeta(googleMetaKey('ga4FetchMeta', accountId), JSON.stringify(meta));
        fireDataChanged();
        logger.log(
          'info',
          'ga4',
          `GA4 pull stored — ${rows.length} page row(s)`,
        );
        return { ok: true, error: null, rowCount: rows.length, meta };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
          rowCount: 0,
          meta: null,
        };
      }
    },
  );
  registerHandle(
    IPC.ga4Query,
    async (_e, input: Ga4QueryInput): Promise<Ga4QueryResult> => {
      const accountId = resolveGoogleAccount('ga4', input.accountId);
      const params = {
        limit: input.limit,
        offset: input.offset,
        search: input.search,
        filter: input.filter,
        accountId,
      };
      const result = await callReaderOrFallback<{
        rows: Ga4QueryResult['rows'];
        total: number;
      }>('queryGa4', [params], () => getDb().queryGa4(params));
      let meta: Ga4FetchMeta | null = null;
      try {
        const raw = getDb().getMeta(googleMetaKey('ga4FetchMeta', accountId));
        if (raw) meta = JSON.parse(raw) as Ga4FetchMeta;
      } catch {
        /* no / corrupt meta — render without the context line */
      }
      return { rows: result.rows, total: result.total, meta };
    },
  );

  // Yandex Metrica. Same shape as GA4: list counters, fetch a date-range
  // snapshot, query crawled pages joined with the stored data. Auth is a
  // personal token from the credential store; rows are keyed by counter.
  const metricaToken = (): string => {
    const token = resolveCredentials('metrica')['token']?.trim() ?? '';
    if (!token) {
      throw new MetricaError(
        'Yandex Metrica is not connected — paste a token in Settings → Integrations → Yandex Metrica.',
        'not-connected',
      );
    }
    // Checked before any request: a pasted blob with spaces or line breaks
    // would otherwise reach undici, whose header error quotes the value.
    if (!/^[A-Za-z0-9._~+/=-]+$/.test(token)) {
      throw new MetricaError(
        'The saved Yandex Metrica token has an unexpected format — paste it again in Settings → Integrations → Yandex Metrica.',
        'token-format',
      );
    }
    return token;
  };
  const resolveMetricaSettings = (): MetricaIntegrationSettings =>
    ({
      ...defaultMetricaSettings(),
      ...(readIntegrationSettings('metrica') ?? {}),
    }) as MetricaIntegrationSettings;
  /** Normaliser that maps Metrica's raw page URLs onto `urls.url` with the
   *  project's own URL rewrite options, so the join matches the crawl. */
  const crawlUrlNormalizer = (): ((url: string) => string | null) => {
    const sess = currentSession();
    let config = sess.lastCrawlConfig;
    if (!config) config = restoreProjectConfig(sess.getDb());
    const c = config ?? DEFAULT_CRAWL_CONFIG;
    const rewrites = {
      stripWww: c.stripWww,
      forceHttps: c.forceHttps,
      lowercasePath: c.lowercasePath,
      trailingSlash: c.trailingSlash,
      keepQueryParams: c.keepQueryParams,
      sortQueryParams: c.sortQueryParams,
      collapseDuplicateSlashes: c.collapseDuplicateSlashes,
      keepHashRoutes: c.renderingMode === 'js' && c.jsRender?.spaRouting === true,
      regexRewrites: compileUrlRegexRewrites(c.urlRegexRewrites),
    };
    return (url) => normalizeUrl(url, undefined, rewrites);
  };
  // Shared by the IPC handlers and the MCP bridge actions.
  const runMetricaListCounters = async (): Promise<MetricaListCountersResult> => {
    try {
      return {
        ok: true,
        error: null,
        errorCode: null,
        counters: await metricaListCounters(metricaToken()),
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        errorCode: err instanceof MetricaError ? err.code : null,
        counters: [],
      };
    }
  };
  /**
   * Pull one counter into the open project. Everything before the first
   * await is synchronous, so the run slot is claimed (or the input
   * rejected) by the time the call returns its promise; the MCP action
   * relies on that to answer at once. One pull per window at a time: two
   * would race on the replace, and the older one could win.
   */
  const runMetricaFetch = (input: MetricaFetchInput): Promise<MetricaFetchResult> => {
    const fail = (
      error: string,
      errorCode: MetricaErrorCode | null,
      cancelled = false,
    ): MetricaFetchResult => ({
      ok: false,
      error,
      errorCode,
      cancelled,
      rowCount: 0,
      meta: null,
    });
    const counterId = String(input.counterId ?? '').trim();
    if (!/^\d+$/.test(counterId)) {
      return Promise.resolve(fail('No Yandex Metrica counter selected.', 'no-counter'));
    }
    const days = input.days;
    if (days !== 7 && days !== 28 && days !== 90) {
      return Promise.resolve(fail('Unsupported Yandex Metrica date range.', 'bad-range'));
    }
    const runSession = currentSession();
    const run = runSession.fetchRuns.metrica;
    if (run.active) {
      return Promise.resolve(fail('A Yandex Metrica fetch is already running in this window.', 'already-running'));
    }
    let token: string;
    let normalize: (url: string) => string | null;
    try {
      token = metricaToken();
      normalize = crawlUrlNormalizer();
    } catch (err) {
      return Promise.resolve(
        fail(
          err instanceof Error ? err.message : String(err),
          err instanceof MetricaError ? err.code : null,
        ),
      );
    }
    // Pin the pull to the project open now. Opening another project in
    // this window replaces `runSession.db`, so identity says whether the
    // result still belongs to the open project.
    const runDb = runSession.getDb();
    const sameProject = (): boolean => runSession.db === runDb;
    const switchedError = (): MetricaError =>
      new MetricaError(
        'Another project was opened during the Yandex Metrica fetch, so its result was discarded. Fetch again in this project.',
        'project-switched',
      );
    const counterName = input.counterName || counterId;
    const abort = new AbortController();
    run.active = true;
    run.cancelRequested = false;
    run.abort = abort;
    run.snapshot = {
      ...idleFetchSnapshot(),
      running: true,
      total: 3,
      provider: counterId,
      startedAt: new Date().toISOString(),
    };
    const sendProgress = (p: MetricaProgress): void => runSession.send(IPC.metricaProgress, p);
    sendProgress({ running: true, report: 'pageviews', reportIndex: 1, reportCount: 3, rows: 0 });
    return (async (): Promise<MetricaFetchResult> => {
      try {
        // The window ends yesterday in the counter's time zone (see metrica.ts).
        const result = await metricaFetchPageMetrics(token, counterId, days, normalize, {
          signal: abort.signal,
          onProgress: (p) => {
            run.snapshot.done = p.reportIndex - 1;
            run.snapshot.detail = `${p.report} report ${p.reportIndex}/${p.reportCount}: ${p.rows} rows`;
            sendProgress({ running: true, ...p });
          },
        });
        if (!sameProject()) throw switchedError();
        const { startDate, endDate } = result;
        const fetchedAt = new Date().toISOString();
        const meta: MetricaFetchMeta = {
          counterId,
          counterName,
          startDate,
          endDate,
          fetchedAt,
          rowCount: result.rows.length,
          truncated: result.truncated,
          sampled: result.sampled,
          totals: result.totals,
        };
        const writeArgs = [result.rows, fetchedAt, counterId, JSON.stringify(meta)] as const;
        // Off the main thread: a large counter is hundreds of thousands of
        // rows. The project check above and the worker post run in the same
        // tick, so the write can't land in a project opened in between.
        await callWriterOrFallback('replaceMetricaResults', [...writeArgs], () => {
          if (!sameProject()) throw switchedError();
          runDb.replaceMetricaResults(...writeArgs);
        });
        if (!sameProject()) throw switchedError();
        // Records the pulled counter and range; picking a counter in the tab
        // also stores it, so every Metrica view reads the counter shown.
        writeIntegrationSettings('metrica', { counterId, counterName, days });
        fireDataChanged(runSession);
        logger.log('info', 'metrica', `Metrica pull stored — ${result.rows.length} page row(s)`);
        run.snapshot = {
          ...run.snapshot,
          running: false,
          done: 3,
          completed: result.rows.length,
          detail: null,
          finishedAt: new Date().toISOString(),
        };
        return {
          ok: true,
          error: null,
          errorCode: null,
          cancelled: false,
          rowCount: result.rows.length,
          meta,
        };
      } catch (err) {
        const cancelled = err instanceof MetricaCancelledError;
        const error = err instanceof Error ? err.message : String(err);
        logger.log(cancelled ? 'info' : 'warn', 'metrica', `Metrica pull ${cancelled ? 'cancelled' : 'failed'}: ${error}`);
        run.snapshot = {
          ...run.snapshot,
          running: false,
          cancelled,
          error: cancelled ? null : error,
          detail: null,
          finishedAt: new Date().toISOString(),
        };
        return fail(error, err instanceof MetricaError ? err.code : null, cancelled);
      } finally {
        run.active = false;
        run.cancelRequested = false;
        run.abort = null;
        sendProgress({ running: false, report: null, reportIndex: 0, reportCount: 3, rows: 0 });
      }
    })();
  };
  /** Abort this window's Metrica pull, if one is running. */
  const cancelMetricaFetch = (): boolean => {
    const run = currentSession().fetchRuns.metrica;
    if (!run.active) return false;
    run.cancelRequested = true;
    run.abort?.abort();
    logger.log('info', 'metrica', 'Metrica pull cancellation requested');
    return true;
  };
  registerHandle(IPC.metricaListCounters, () => runMetricaListCounters());
  registerHandle(IPC.metricaFetch, (_e, input: MetricaFetchInput) => runMetricaFetch(input));
  registerHandle(IPC.metricaCancel, () => {
    cancelMetricaFetch();
  });
  registerHandle(
    IPC.metricaQuery,
    async (_e, input: MetricaQueryInput): Promise<MetricaQueryResult> => {
      const counterId = input.counterId || resolveMetricaSettings().counterId;
      const params = {
        limit: input.limit,
        offset: input.offset,
        search: input.search,
        filter: input.filter,
        counterId,
      };
      const result = await callReaderOrFallback<{
        rows: MetricaQueryResult['rows'];
        total: number;
        notice: MetricaNotice | null;
      }>('queryMetrica', [params], () => getDb().queryMetrica(params));
      let meta: MetricaFetchMeta | null = null;
      try {
        const raw = counterId ? getDb().getMeta(`metricaFetchMeta:${counterId}`) : null;
        if (raw) meta = JSON.parse(raw) as MetricaFetchMeta;
      } catch {
        /* no / corrupt meta — render without the context line */
      }
      return { rows: result.rows, total: result.total, meta, notice: result.notice ?? null };
    },
  );

  // V1 Faz 7 — AI integrations (OpenAI / Anthropic / Ollama). The
  // renderer hands over a prompt template + URL list; the handler
  // substitutes per-URL variables from the crawl DB, then drives a
  // small concurrency pool through the chosen provider.
  const substitutePrompt = (
    template: string,
    ctx: {
      url: string;
      title: string | null;
      metaDescription: string | null;
      h1: string | null;
      body: string | null;
    },
  ): string => {
    /** Body cap — keep prompts under control on long pages. */
    const BODY_MAX = 2000;
    const body = (ctx.body ?? '').slice(0, BODY_MAX);
    return template
      .replace(/\{url\}/g, ctx.url)
      .replace(/\{title\}/g, ctx.title ?? '')
      .replace(/\{description\}/g, ctx.metaDescription ?? '')
      .replace(/\{h1\}/g, ctx.h1 ?? '')
      .replace(/\{body\}/g, body);
  };

  // Shared AI batch orchestrator — driven by the renderer's `aiRun` IPC
  // (awaits) and the MCP bridge's non-blocking `ai-run` action (polls
  // `fetch-progress`). Updates the session's ai run snapshot throughout.
  async function runAiJob(input: AiRunInput): Promise<AiRunResult> {
    const runSession = currentSession();
    const run = runSession.fetchRuns.ai;
    if (run.active) {
      return { completed: 0, failed: 0, cancelled: true };
    }
    const urls = Array.from(
      new Set(
        (input.urls ?? []).filter(
          (u): u is string => typeof u === 'string' && u.length > 0,
        ),
      ),
    );
    if (urls.length === 0 || !input.prompt?.trim()) {
      run.snapshot = {
        ...idleFetchSnapshot(),
        provider: input.provider,
        finishedAt: new Date().toISOString(),
      };
      return { completed: 0, failed: 0, cancelled: false };
    }
    const runDb = runSession.getDb();
    const model = resolveModel(input.provider, input.model);
    const concurrency = defaultConcurrency(input.provider);

    // Build per-URL prompts up-front so a missing page doesn't get
    // queued; URLs that aren't in the DB are skipped silently.
    const items: AiBatchItem[] = [];
    for (const url of urls) {
      const ctx = runDb.getAiContext(url);
      if (!ctx) continue;
      items.push({
        url,
        prompt: substitutePrompt(input.prompt, ctx),
      });
    }
    if (items.length === 0) {
      run.snapshot = {
        ...idleFetchSnapshot(),
        provider: input.provider,
        finishedAt: new Date().toISOString(),
      };
      return { completed: 0, failed: 0, cancelled: false };
    }

    run.active = true;
    run.cancelRequested = false;
    run.snapshot = {
      ...idleFetchSnapshot(),
      running: true,
      total: items.length,
      provider: input.provider,
      startedAt: new Date().toISOString(),
    };
    logger.log(
      'info',
      'ai',
      `${input.provider}/${model} run started — ${items.length} prompt(s) (concurrency=${concurrency})`,
    );
    try {
      const result = await runAiBatch({
        provider: input.provider,
        model,
        concurrency,
        items,
        isCancelled: () => run.cancelRequested,
        onResult: (outcome) => {
          try {
            const fetchedAt = new Date().toISOString();
            if (outcome.ok && outcome.output) {
              runDb.upsertAiResult(
                outcome.url,
                input.provider,
                outcome.output.model,
                outcome.output.text,
                outcome.output.tokensIn,
                outcome.output.tokensOut,
                'ok',
                null,
                fetchedAt,
              );
            } else {
              runDb.upsertAiResult(
                outcome.url,
                input.provider,
                model,
                '',
                null,
                null,
                'error',
                outcome.error ?? 'Unknown error',
                fetchedAt,
              );
            }
          } catch (err) {
            logger.log(
              'error',
              'ai',
              `DB write failed for ${outcome.url}: ${
                err instanceof Error ? err.message : String(err)
              }`,
            );
          }
          if (outcome.ok) run.snapshot.completed++;
          else run.snapshot.failed++;
        },
        onProgress: (done, total, currentUrl) => {
          run.snapshot.done = done;
          run.snapshot.total = total;
          run.snapshot.currentUrl = currentUrl;
          runSession.send(IPC.aiProgress, {
            done,
            total,
            currentUrl,
            running: true,
          });
        },
      });
      run.snapshot = {
        ...run.snapshot,
        running: false,
        done: result.completed + result.failed,
        completed: result.completed,
        failed: result.failed,
        cancelled: result.cancelled,
        currentUrl: null,
        finishedAt: new Date().toISOString(),
      };
      runSession.send(IPC.aiProgress, {
        done: result.completed + result.failed,
        total: items.length,
        currentUrl: null,
        running: false,
      });
      fireDataChanged(runSession);
      return result;
    } catch (err) {
      run.snapshot = {
        ...run.snapshot,
        running: false,
        currentUrl: null,
        finishedAt: new Date().toISOString(),
        error: err instanceof Error ? err.message : String(err),
      };
      throw err;
    } finally {
      run.active = false;
      run.cancelRequested = false;
    }
  }

  registerHandle(
    IPC.aiRun,
    async (_e, input: AiRunInput): Promise<AiRunResult> => runAiJob(input),
  );

  // ── Faz 5 — MCP client + in-app assistant ──────────────────────────
  //
  // The registry lives in mcp-client.ts (its own 0600 file under userData,
  // secrets encrypted with the same safeStorage helpers as the credential
  // store). These handlers are thin: everything stateful — connections,
  // approvals, the tool loop — belongs to the two modules, so a second
  // project window drives the same server processes instead of spawning
  // its own copy of every MCP server.

  registerHandle(IPC.mcpServersList, (): McpServerConfig[] => mcpClient.listServers());

  registerHandle(
    IPC.mcpServersSave,
    (_e, servers: McpServerConfig[]): McpServerConfig[] =>
      mcpClient.saveServers(Array.isArray(servers) ? servers : []),
  );

  registerHandle(
    IPC.mcpServerConnect,
    async (_e, id: string): Promise<McpServerStatus> => {
      try {
        return await mcpClient.connect(id);
      } catch {
        // The failure is already recorded on the status row; surfacing it
        // as a rejected IPC call would make every caller write the same
        // try/catch to read an error it can just render.
        return mcpClient.statusOf(id);
      }
    },
  );

  registerHandle(IPC.mcpServerDisconnect, (_e, id: string): McpServerStatus => {
    mcpClient.disconnect(id);
    return mcpClient.statusOf(id);
  });

  registerHandle(IPC.mcpServerStatuses, (): McpServerStatus[] => mcpClient.statuses());

  registerHandle(
    IPC.mcpToolsList,
    async (_e, serverIds: string[]): Promise<McpToolsListResult> => {
      const { tools, errors } = await mcpClient.toolsFor(
        Array.isArray(serverIds) ? serverIds : [],
      );
      return { tools: [...builtinToolInfos(), ...tools], errors };
    },
  );

  registerHandle(
    IPC.mcpPolicySet,
    (_e, serverId: string, tool: string, policy: McpToolPolicy): void => {
      mcpClient.setPolicy(serverId, tool, policy);
    },
  );

  registerHandle(IPC.mcpPolicyList, (): Record<string, McpToolPolicy> =>
    mcpClient.listPolicies(),
  );

  registerHandle(
    IPC.assistantSend,
    async (e, input: AssistantSendInput): Promise<AssistantSendResult> => {
      const runSession = currentSession();
      const runKey = e.sender.id;
      return runAssistantTurn(input, {
        db: () => runSession.getDb(),
        emit: (event: AssistantEvent) => runSession.send(IPC.assistantEvent, event),
        runKey,
      });
    },
  );

  registerHandle(IPC.assistantCancel, (e): void => {
    cancelAssistant(e.sender.id);
  });

  registerHandle(IPC.assistantApprove, (_e, input: AssistantApprovalInput): void => {
    resolveApproval(input.requestId, input.decision);
  });

  registerHandle(IPC.aiCancel, () => {
    const run = currentSession().fetchRuns.ai;
    if (run.active) {
      run.cancelRequested = true;
      logger.log('info', 'ai', 'run cancellation requested');
    }
  });

  // Settings → Integrations → AI provider → Model & Prompt.
  const aiSettingsState = (): AiSettingsState => ({
    settings: allAiProviderSettings(),
    usage: aiUsage(),
    defaultModels: { ...AI_DEFAULT_MODELS },
  });
  const isAiProvider = (v: unknown): v is AiProvider =>
    typeof v === 'string' && (AI_PROVIDERS as readonly string[]).includes(v);
  registerHandle(IPC.aiSettingsGet, (): AiSettingsState => aiSettingsState());
  registerHandle(IPC.aiSettingsSet, (_e, provider: unknown, settings: unknown): AiSettingsState => {
    if (isAiProvider(provider)) setAiProviderSettings(provider, settings);
    return aiSettingsState();
  });
  registerHandle(IPC.aiUsageReset, (_e, provider: unknown): AiSettingsState => {
    if (isAiProvider(provider)) resetAiUsage(provider);
    return aiSettingsState();
  });
  registerHandle(
    IPC.aiModels,
    async (_e, provider: unknown, model: unknown): Promise<AiModelsResult> => {
      if (!isAiProvider(provider)) return { ok: false, model: '', error: 'Unknown provider' };
      const effective = resolveModel(provider, typeof model === 'string' ? model : undefined);
      try {
        const models = await listProviderModels(provider);
        return { ok: true, model: effective, models, offered: aiModelOffered(provider, effective, models) };
      } catch (err) {
        return { ok: false, model: effective, error: err instanceof Error ? err.message : String(err) };
      }
    },
  );

  registerHandle(
    IPC.aiQuery,
    async (_e, input: AiQueryInput): Promise<AiQueryResult> => {
      const params = {
        limit: input.limit,
        offset: input.offset,
        search: input.search,
        provider: input.provider,
        filter: input.filter,
      };
      return callReaderOrFallback<AiQueryResult>(
        'queryAi',
        [params],
        () => getDb().queryAi(params),
      );
    },
  );

  // V1 Faz 7 — third-party SEO authority providers (Ahrefs / Majestic /
  // Moz / Semrush). Same shape as the AI run: pin the DB to the active
  // project, fan URLs through the provider's per-URL endpoint, persist
  // ok/error rows so partial outages are visible in the UI.
  // Shared SEO-authority batch orchestrator — driven by the renderer's
  // `seoRun` IPC (awaits) and the MCP bridge's non-blocking `seo-run`
  // action (polls `fetch-progress`). Updates the session's seo run snapshot.
  async function runSeoJob(input: SeoRunInput): Promise<SeoRunResult> {
    const runSession = currentSession();
    const run = runSession.fetchRuns.seo;
    if (run.active) return { completed: 0, failed: 0, cancelled: true };
    const urls = Array.from(
      new Set(
        (input.urls ?? []).filter(
          (u): u is string => typeof u === 'string' && u.length > 0,
        ),
      ),
    );
    if (urls.length === 0) {
      run.snapshot = {
        ...idleFetchSnapshot(),
        provider: input.provider,
        finishedAt: new Date().toISOString(),
      };
      return { completed: 0, failed: 0, cancelled: false };
    }
    const runDb = runSession.getDb();
    run.active = true;
    run.cancelRequested = false;
    run.snapshot = {
      ...idleFetchSnapshot(),
      running: true,
      total: urls.length,
      provider: input.provider,
      startedAt: new Date().toISOString(),
    };
    logger.log('info', 'seo', `${input.provider} run started — ${urls.length} URL(s)`);
    try {
      const result = await runSeoBatch({
        provider: input.provider,
        urls,
        isCancelled: () => run.cancelRequested,
        onResult: (outcome) => {
          try {
            runDb.upsertSeoResult(
              outcome.url,
              input.provider,
              outcome.metrics,
              outcome.ok ? 'ok' : 'error',
              outcome.error,
              new Date().toISOString(),
            );
          } catch (err) {
            logger.log(
              'error',
              'seo',
              `DB write failed for ${outcome.url}: ${
                err instanceof Error ? err.message : String(err)
              }`,
            );
          }
          if (outcome.ok) run.snapshot.completed++;
          else run.snapshot.failed++;
        },
        onProgress: (done, total, currentUrl) => {
          run.snapshot.done = done;
          run.snapshot.total = total;
          run.snapshot.currentUrl = currentUrl;
          runSession.send(IPC.seoProgress, {
            done,
            total,
            currentUrl,
            running: true,
          });
        },
      });
      run.snapshot = {
        ...run.snapshot,
        running: false,
        done: result.completed + result.failed,
        completed: result.completed,
        failed: result.failed,
        cancelled: result.cancelled,
        currentUrl: null,
        finishedAt: new Date().toISOString(),
      };
      runSession.send(IPC.seoProgress, {
        done: result.completed + result.failed,
        total: urls.length,
        currentUrl: null,
        running: false,
      });
      fireDataChanged(runSession);
      return result;
    } catch (err) {
      run.snapshot = {
        ...run.snapshot,
        running: false,
        currentUrl: null,
        finishedAt: new Date().toISOString(),
        error: err instanceof Error ? err.message : String(err),
      };
      throw err;
    } finally {
      run.active = false;
      run.cancelRequested = false;
    }
  }

  registerHandle(
    IPC.seoRun,
    async (_e, input: SeoRunInput): Promise<SeoRunResult> => runSeoJob(input),
  );
  registerHandle(IPC.seoCancel, () => {
    const run = currentSession().fetchRuns.seo;
    if (run.active) {
      run.cancelRequested = true;
      logger.log('info', 'seo', 'run cancellation requested');
    }
  });
  registerHandle(
    IPC.seoQuery,
    async (_e, input: SeoQueryInput): Promise<SeoQueryResult> => {
      const params = {
        limit: input.limit,
        offset: input.offset,
        search: input.search,
        provider: input.provider,
        filter: input.filter,
      };
      return callReaderOrFallback<SeoQueryResult>(
        'querySeo',
        [params],
        () => getDb().querySeo(params),
      );
    },
  );

  // V1 Faz 7 — Google Search Console URL Inspection. Sequential — the
  // API caps at 2 000 calls / day per property; running in parallel
  // doesn't speed it up materially and risks burning quota on errors.
  registerHandle(
    IPC.gscInspectRun,
    async (_e, input: GscInspectRunInput): Promise<GscInspectRunResult> => {
      const runSession = currentSession();
      const run = runSession.fetchRuns.gscInspect;
      if (run.active) {
        return { completed: 0, failed: 0, cancelled: true };
      }
      const urls = Array.from(
        new Set(
          (input.urls ?? []).filter(
            (u): u is string => typeof u === 'string' && u.length > 0,
          ),
        ),
      );
      if (!input.property || urls.length === 0) {
        return { completed: 0, failed: 0, cancelled: false };
      }
      const runDb = runSession.getDb();
      const inspectAccountId = resolveGoogleAccount('gsc', input.accountId);
      run.active = true;
      run.cancelRequested = false;
      let completed = 0;
      let failed = 0;
      let done = 0;
      logger.log(
        'info',
        'gsc',
        `URL Inspection run started — ${urls.length} URL(s) for ${input.property}`,
      );
      runSession.send(IPC.gscInspectProgress, {
        done: 0,
        total: urls.length,
        currentUrl: null,
        running: true,
      });
      try {
        for (const url of urls) {
          if (run.cancelRequested) break;
          runSession.send(IPC.gscInspectProgress, {
            done,
            total: urls.length,
            currentUrl: url,
            running: true,
          });
          const fetchedAt = new Date().toISOString();
          try {
            const raw = await inspectUrl(input.property, url, inspectAccountId);
            const result: GscInspectionResult = {
              ...raw,
              status: 'ok',
              error: null,
              fetchedAt,
            };
            runDb.upsertGscInspection(url, result, inspectAccountId);
            completed++;
          } catch (err) {
            runDb.upsertGscInspection(url, {
              verdict: null,
              coverageState: null,
              robotsTxtState: null,
              indexingState: null,
              lastCrawlTime: null,
              googleCanonical: null,
              userCanonical: null,
              mobileVerdict: null,
              ampVerdict: null,
              richResultsVerdict: null,
              status: 'error',
              error: err instanceof Error ? err.message : String(err),
              fetchedAt,
            }, inspectAccountId);
            failed++;
          }
          done++;
        }
        runSession.send(IPC.gscInspectProgress, {
          done,
          total: urls.length,
          currentUrl: null,
          running: false,
        });
        fireDataChanged(runSession);
        return {
          completed,
          failed,
          cancelled: run.cancelRequested && done < urls.length,
        };
      } finally {
        run.active = false;
        run.cancelRequested = false;
      }
    },
  );
  registerHandle(IPC.gscInspectCancel, () => {
    const run = currentSession().fetchRuns.gscInspect;
    if (run.active) {
      run.cancelRequested = true;
      logger.log('info', 'gsc', 'URL Inspection cancellation requested');
    }
  });

  // V1 Faz 7 — Google Sheets export. Uses the shared OAuth keystone
  // (the user connects once on the GSC/GA4 flows or via the Sheets
  // integration card). Creates a fresh spreadsheet per export.
  registerHandle(
    IPC.exportSheets,
    async (_e, input: ExportSheetsInput): Promise<ExportSheetsResult> => {
      try {
        const title =
          input.title?.trim() ||
          `FreeCrawl — ${input.category} — ${new Date().toISOString().slice(0, 10)}`;
        const result = await exportCategoryToSheets(getDb(), input.category, title);
        return {
          ok: true,
          error: null,
          url: result.spreadsheetUrl,
          rowsWritten: result.rowsWritten,
        };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
          url: null,
          rowsWritten: 0,
        };
      }
    },
  );

  // V1 Faz 7 — BigQuery export. Service-account auth (JWT-bearer
  // grant); paste the JSON key + project ID in Settings → Integrations.
  // V1 closeout — Detail Panel Analytics sub-tab. One read query
  // merges GSC + GA4 + URL Inspection for the selected URL.
  registerHandle(
    IPC.urlAnalyticsGet,
    async (_e, url: string): Promise<UrlAnalyticsDetail | null> => {
      if (!url) return null;
      // Scoped to the project's selected accounts so the panel agrees
      // with what the Search Console / GA4 / Metrica tabs are showing.
      const args: [string, string, string, string] = [
        url,
        resolveGoogleAccount('gsc'),
        resolveGoogleAccount('ga4'),
        resolveMetricaSettings().counterId,
      ];
      return callReaderOrFallback<UrlAnalyticsDetail | null>(
        'getUrlAnalytics',
        args,
        () => getDb().getUrlAnalytics(...args),
      );
    },
  );

  registerHandle(
    IPC.exportBigquery,
    async (_e, input: ExportBigqueryInput): Promise<ExportBigqueryResult> => {
      try {
        const result = await exportCategoryToBigQuery(getDb(), input.category);
        return {
          ok: true,
          error: null,
          consoleUrl: result.consoleUrl,
          tableRef: result.tableRef,
          rowsWritten: result.rowsWritten,
        };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
          consoleUrl: null,
          tableRef: null,
          rowsWritten: 0,
        };
      }
    },
  );

  // Stream new entries to the logs window in coalesced batches. A heavy
  // crawl emits 100–300 logs/s; sending each as its own IPC message
  // saturated the renderer's event loop and caused visible UI stutters
  // even with renderer-side batching, because every IPC dispatch
  // costs serialise + V8-deserialise + main-thread work in the
  // renderer process. Batching at 100 ms drops IPC volume by ~10–30×
  // while still feeling "live" in the log panel.
  let logsBatch: LogEntry[] = [];
  let logsFlushTimer: NodeJS.Timeout | null = null;
  const flushLogsBatch = (): void => {
    logsFlushTimer = null;
    if (logsBatch.length === 0) return;
    const payload = logsBatch;
    logsBatch = [];
    // Fan out to each open Logs popup, but scope every window to its OWN
    // crawler entries (entry.windowId === owner) plus app-global infra logs
    // (windowId undefined). Two windows' crawls therefore never mix.
    for (const [ownerWcId, win] of logsWindows) {
      if (win.isDestroyed()) continue;
      const subset = payload.filter(
        (e) => e.windowId === undefined || e.windowId === ownerWcId,
      );
      if (subset.length > 0) win.webContents.send(IPC.logsBatch, subset);
    }
  };
  logger.subscribe((entry) => {
    if (logsWindows.size === 0) return;
    logsBatch.push(entry);
    if (logsFlushTimer === null) {
      logsFlushTimer = setTimeout(flushLogsBatch, 100);
    }
  });

  // Prefs — synchronous bulk read so preload can hydrate before the
  // renderer renders (avoids column-width / panel-size flash on startup).
  ipcMain.on(IPC.prefsGetAllSync, (e) => {
    loadPrefs();
    // The OS language preferences ride along on this one blocking round
    // trip rather than costing a second `sendSync`, so the renderer can
    // resolve its startup locale before React mounts. Derived, never
    // persisted — writing it into `prefsCache` would leak it into
    // prefs.json and read back as an explicit user choice.
    e.returnValue = {
      prefs: prefsCache,
      systemLanguages: app.getPreferredSystemLanguages(),
    };
  });
  registerHandle(IPC.prefsSet, (_e, key: string, value: unknown) => {
    loadPrefs();
    prefsCache[key] = value;
    schedulePrefsWrite();
    // V1 Faz 8 Phase 2 — when the renderer switches language, rebuild the
    // app menu so File/View/Help/etc. labels follow immediately. Cheap;
    // rebuildMenu is also the recent-projects refresh path. The tray is
    // rebuilt on the same path: its labels come from the same label set
    // but its own refresh only fires on window show/hide.
    if (key === 'uiLanguage' && isMenuLang(value)) {
      rebuildMenu();
      rebuildTrayMenu?.();
    }
    // Settings ▸ Theme in any window: the pref is already in the cache, so
    // this is the fan-out to the other windows + menu + native theme.
    if (key === 'uiTheme') applyUiTheme(normalizeUiTheme(value), { persist: false });
  });
  registerHandle(IPC.prefsDelete, (_e, key: string) => {
    loadPrefs();
    delete prefsCache[key];
    schedulePrefsWrite();
  });

  /** Wave 6 — Cached most-recent crawl config so the crash-recovery
   * resume can re-create a Crawler without forcing the user to fill
   * in the Start dialog again. Persisted across restarts via DB
   * project_meta so it survives the very crash we're recovering from. */
  function attachCrawlerListeners(crawler: Crawler, sess: ProjectSession): void {
    // Keep the OS from suspending/App-Napping us while this crawl runs.
    // On macOS a backgrounded crawl otherwise gets App Nap's priority
    // reduction + timer throttling + disk-I/O throttling (and on Apple
    // Silicon, background-QoS work is confined to E-cores); on laptops
    // generally, system sleep would kill the crawl outright.
    // `prevent-app-suspension` is the cheapest blocker level — the
    // display may still turn off. Released on 'done' AND 'stopped'
    // (done is suppressed after stop(), so both hooks are required),
    // deliberately BEFORE the zombie-crawler guard in the handlers
    // below: a superseded crawler must still drop its blocker hold.
    acquireCrawlPowerBlocker(crawler);
    crawler.on('done', () => releaseCrawlPowerBlocker(crawler));
    crawler.on('stopped', () => releaseCrawlPowerBlocker(crawler));
    // Start throttled if the machine is already hot (macOS-only no-op
    // elsewhere) — the thermal-state-change listener only covers
    // *changes* after launch.
    applyCurrentThermalState(crawler);
    // Bound to the launching session so progress/done/error reach THAT
    // window (multi-window) — these callbacks run outside any IPC handler's
    // AsyncLocalStorage context, so they can't use `currentSession()`.
    crawler.on('progress', (p: CrawlProgress) => {
      // A superseded crawler must not clobber the live crawl's UI state
      // — but its own terminal `running: false` frame is still valid
      // when NO crawl is active, and dropping it is what left the UI
      // pinned to "Running" with a dead Stop/Pause button. The 200 ms
      // progress throttle can push that frame past the 'done' handler,
      // which has already set `activeCrawler = null` by then.
      if (
        sess.activeCrawler !== crawler &&
        !(sess.activeCrawler === null && !p.running)
      ) {
        return;
      }
      sess.latestProgress = p;
      sess.send(IPC.crawlProgress, p);
      freezeWatchdog.updateCounters({
        crawled: p.crawled,
        discovered: p.discovered,
        pending: p.pending,
        failed: p.failed,
      });
      maybeBatchAutoSave(sess, p);
    });
    crawler.on('done', (summary: CrawlSummary) => {
      if (sess.activeCrawler !== crawler) return;
      logger.log(
        'info',
        'crawler',
        `Crawl done: total=${summary.total} avgResp=${summary.avgResponseTimeMs}ms totalBytes=${summary.totalBytes}`,
      );
      freezeWatchdog.note(
        `[CRAWL] done total=${summary.total} failed=${sess.latestProgress?.failed ?? '?'} ` +
          `avgResp=${summary.avgResponseTimeMs}ms elapsed=${Math.round((sess.latestProgress?.elapsedMs ?? 0) / 1000)}s`,
      );
      sess.send(IPC.crawlDone, summary);
      sess.activeCrawler = null;
      // Free the MCP crawl lease so a queued agent start_crawl can proceed.
      releaseSessionLease(sess);
      // One fewer live crawl — give the survivors back their share of the
      // global concurrency budget.
      rebalanceGlobalConcurrency();
      freezeWatchdog.setMainOp('idle');
      // V1 Faz 6 — if this run was kicked off by the scheduler, record
      // the result so the dialog's "Last status" row reflects the outcome.
      if (sess.crawlerStartedByScheduler) {
        sess.crawlerStartedByScheduler = false;
        recordFireResult(schedulerStore, sess.currentProjectPath, 'success');
        const spec = getSchedule(schedulerStore, sess.currentProjectPath)?.spec;
        if (spec?.afterCrawl || spec?.autoCompare) {
          void runScheduledAfterCrawl(
            sess,
            spec.afterCrawl ?? { export: 'none', outputDir: '', sheets: false, webhook: false },
            spec.autoCompare === true,
          );
        }
      }
      if (Notification.isSupported() && !sess.window?.isFocused()) {
        try {
          new Notification({
            title: 'FreeCrawl SEO Tool',
            body: L()
              .notifCrawlFinished.replace('{urls}', summary.total.toLocaleString())
              .replace('{ms}', String(Math.round(summary.avgResponseTimeMs))),
            silent: false,
          }).show();
        } catch {
          /* Linux without notification daemon — swallow */
        }
      }
    });
    crawler.on('error', (msg: string) => {
      if (sess.activeCrawler !== crawler) return;
      logger.log('error', 'crawler', msg, undefined, sess.logTag);
      sess.latestCrawlError = msg;
      sess.send(IPC.crawlError, msg);
      // A crawl that errors out still holds the lease — release it so the
      // queue drains instead of stalling on a dead crawl.
      releaseSessionLease(sess);
      rebalanceGlobalConcurrency();
      // Headless (MCP agent) crawls surface errors through the bridge, not a
      // modal on the desktop window.
      if (sess.kind !== 'headless') maybeShowDiagnosticDialog(msg, sess.logTag);
      if (sess.crawlerStartedByScheduler) {
        sess.crawlerStartedByScheduler = false;
        recordFireResult(schedulerStore, sess.currentProjectPath, 'failure');
      }
    });
    // A user/agent stop (or the crawler stopping itself) suppresses 'done',
    // so the lease must also be freed here. Guarded by the zombie-crawler
    // check: a superseded crawler (takeover) sees `activeCrawler !== crawler`
    // and skips, leaving the NEW crawl's freshly-granted lease intact.
    crawler.on('stopped', () => {
      if (sess.activeCrawler !== crawler) return;
      freezeWatchdog.note(
        `[CRAWL] stopped crawled=${sess.latestProgress?.crawled ?? '?'} ` +
          `pending=${sess.latestProgress?.pending ?? '?'} failed=${sess.latestProgress?.failed ?? '?'}`,
      );
      releaseSessionLease(sess);
      rebalanceGlobalConcurrency();
    });
    crawler.on('warn', (msg: string) => {
      if (sess.activeCrawler !== crawler) return;
      logger.log('warn', 'crawler', msg, undefined, sess.logTag);
    });
    crawler.on('info', (msg: string) => {
      if (sess.activeCrawler !== crawler) return;
      logger.log('info', 'crawler', msg, undefined, sess.logTag);
    });
    // No active-crawler check: this arrives after `done` has cleared it.
    crawler.on('webhook', (r: { ok: boolean; message: string }) => {
      logger.log(r.ok ? 'info' : 'warn', 'crawler', r.message, undefined, sess.logTag);
    });
    crawler.on('debug', (msg: string) => {
      if (sess.activeCrawler !== crawler) return;
      logger.log('debug', 'crawler', msg, undefined, sess.logTag);
    });
  }

  /**
   * Settings → Reports branding, validated: unknown keys dropped, the
   * accent colour must be a hex triplet, the logo must be an image data URL.
   */
  function readReportBranding(): ReportBranding {
    const raw = prefsCache['reportBranding'];
    if (!raw || typeof raw !== 'object') return {};
    const r = raw as Record<string, unknown>;
    const str = (v: unknown): string | undefined =>
      typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;
    const accent = str(r['accentColor']);
    const logo = str(r['logoDataUrl']);
    return {
      brandName: str(r['brandName']),
      preparedBy: str(r['preparedBy']),
      accentColor: accent && /^#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/.test(accent) ? accent : undefined,
      logoDataUrl: logo && logo.startsWith('data:image/') && logo.length <= 1_500_000 ? logo : undefined,
    };
  }

  /**
   * Renders the HTML report to PDF with Chromium's own printer: the same
   * document the HTML export writes, so branding, Unicode text and fonts
   * come out exactly as in the browser — no PDF library, no font files.
   */
  async function writePdfReport(
    db: ProjectDb,
    filePath: string,
    data?: HtmlReportData,
  ): Promise<number> {
    const html = await renderHtmlReport(db, {
      startUrl: db.getMeta('lastStartUrl') ?? '',
      branding: readReportBranding(),
      maxUrlsPerIssue: PDF_MAX_URLS_PER_ISSUE,
      data,
    });
    const tmpHtml = join(app.getPath('temp'), `freecrawl-report-${Date.now()}-${randomBytes(4).toString('hex')}.html`);
    await writeFile(tmpHtml, html, 'utf8');
    const win = new BrowserWindow({
      show: false,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false },
    });
    try {
      await win.loadFile(tmpHtml);
      const pdf = await win.webContents.printToPDF({
        printBackground: true,
        pageSize: 'A4',
        margins: { top: 0.5, bottom: 0.5, left: 0.5, right: 0.5 },
      });
      await writeFile(filePath, pdf);
      return pdf.byteLength;
    } finally {
      win.destroy();
      await unlink(tmpHtml).catch(() => undefined);
    }
  }

  /**
   * Post-crawl work a schedule asked for: an export into a timestamped
   * sub-folder, a Google Sheets push, and a webhook carrying the results.
   * Best-effort — every step logs its own failure and never touches the
   * schedule's "last status", which reflects the crawl itself.
   */
  async function runScheduledAfterCrawl(
    sess: ProjectSession,
    after: ScheduleAfterCrawl,
    autoCompare = false,
  ): Promise<void> {
    const db = sess.getDb();
    const startUrl = db.getMeta('lastStartUrl') ?? '';
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').replace('T', '_').slice(0, 19);
    const project = basename(sess.currentProjectPath, '.seoproject') || 'crawl';
    const files: string[] = [];
    const errors: string[] = [];
    // Auto Compare Crawls: what changed since the crawl this one replaced.
    let comparison: PreviousCrawlComparison | null = null;
    if (autoCompare) {
      try {
        comparison = await compareWithPreviousViaPool(sess);
        if (comparison) {
          const c = comparison.counts;
          logger.log(
            'info',
            'main',
            `Auto Compare: +${c.added} / -${c.removed} pages, ${comparison.issues.length} check(s) changed since ${comparison.previousTakenAt}`,
            undefined,
            sess.logTag,
          );
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        errors.push(`compare: ${msg}`);
        logger.log('warn', 'main', `Auto Compare failed: ${msg}`, undefined, sess.logTag);
      }
    }
    let exportDir: string | null = null;
    if (after.export !== 'none' && after.outputDir) {
      exportDir = join(after.outputDir, `${project}-${stamp}`);
      try {
        await mkdir(exportDir, { recursive: true });
        if (after.export === 'bulk') {
          const r = await runBulkExport(db, exportDir);
          files.push(...r.files.map((f) => f.filePath));
          errors.push(...r.errors.map((e) => `${e.label}: ${e.error}`));
        } else if (after.export === 'seo-audit') {
          const r = await runSeoAuditExport(db, exportDir);
          files.push(...r.files.map((f) => f.filePath));
          errors.push(...r.errors.map((e) => `${e.label}: ${e.error}`));
        } else if (after.export === 'html') {
          const target = join(exportDir, 'report.html');
          await exportHtmlReport(db, target, { startUrl, branding: readReportBranding() });
          files.push(target);
        } else if (after.export === 'pdf') {
          const target = join(exportDir, 'report.pdf');
          await writePdfReport(db, target);
          files.push(target);
        }
        if (comparison) files.push(...(await writeCrawlChangesCsvs(comparison, exportDir)));
        logger.log('info', 'main', `Scheduled export (${after.export}) wrote ${files.length} file(s) to ${exportDir}`, undefined, sess.logTag);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        errors.push(`export: ${msg}`);
        logger.log('warn', 'main', `Scheduled export failed: ${msg}`, undefined, sess.logTag);
      }
    }
    let sheetsUrl: string | null = null;
    if (after.sheets) {
      try {
        const r = await exportCategoryToSheets(db, 'all', `FreeCrawl — ${project} — ${stamp}`);
        sheetsUrl = r.spreadsheetUrl;
        logger.log('info', 'main', `Scheduled Sheets export: ${sheetsUrl} (${r.rowsWritten} rows)`, undefined, sess.logTag);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        errors.push(`sheets: ${msg}`);
        logger.log('warn', 'main', `Scheduled Sheets export failed: ${msg}`, undefined, sess.logTag);
      }
    }
    if (after.webhook) {
      const url = sess.lastCrawlConfig?.webhookUrl?.trim() ?? '';
      if (!url) {
        logger.log('warn', 'main', 'Scheduled webhook skipped: no webhook URL in Settings → Webhook', undefined, sess.logTag);
      } else {
        let counts: WebhookCounts;
        try {
          counts = await webhookCountsFor(sess);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          logger.log('warn', 'main', `Scheduled webhook skipped: the crawl's results could not be read (${msg})`, undefined, sess.logTag);
          return;
        }
        const { summary, issues } = counts;
        // Raw document for Zapier / n8n / own endpoints; Slack, Discord
        // and Teams get a readable message built from the same facts.
        const r = await postWebhookMessage(
          url,
          sess.lastCrawlConfig?.webhookFormat,
          {
            event: 'scheduled-export',
            finishedAt: new Date().toISOString(),
            startUrl,
            project: sess.currentProjectPath,
            export: after.export,
            exportDir,
            files,
            sheetsUrl,
            errors,
            summary,
            issues,
            // Issue-level "what changed"; the crawl-changes CSVs carry the
            // page-level detail.
            ...(comparison
              ? {
                  comparison: {
                    previousCrawlAt: comparison.previousTakenAt,
                    pagesBefore: comparison.totalPrevious,
                    pagesNow: comparison.totalCurrent,
                    changes: comparison.counts,
                    issues: comparison.issues.slice(0, 100),
                  },
                }
              : {}),
          },
          buildScheduledCrawlNotice({
            project,
            startUrl,
            summary,
            issues,
            exportKind: after.export,
            exportDir,
            fileCount: files.length,
            sheetsUrl,
            errors,
            comparison,
          }),
        );
        logger.log(r.ok ? 'info' : 'warn', 'main', `Scheduled webhook (${r.format}) ${r.ok ? 'delivered' : 'failed'} (status ${r.status ?? 'n/a'}, ${r.durationMs} ms)${r.ok ? '' : `: ${r.detail}`}`, undefined, sess.logTag);
      }
    }
  }

  /**
   * Top Words over title + meta + H1, optionally over the stored page
   * bodies too. Bodies are reduced to main-content prose on the parser
   * workers, four at a time, so a 60k-page corpus never stalls the UI;
   * the aggregator keeps one page of text alive at a time.
   */
  async function computeTopWords(input: TopWordsInput): Promise<TopWordsRow[]> {
    const db = getDb();
    const opts = { limit: input.limit, minLength: input.minLength, locale: input.locale };
    if (!input.includeBody) return aggregateTopWords(db.seoTextCorpus(), opts);
    const agg = createTopWordsAggregator(opts);
    for (const text of db.seoTextCorpus()) agg.add(text);
    const selector = currentSession().lastCrawlConfig?.contentAreaSelector || undefined;
    const BATCH = 4;
    let batch: Promise<string>[] = [];
    const drain = async (): Promise<void> => {
      for (const text of await Promise.all(batch)) if (text) agg.add(text);
      batch = [];
    };
    for (const { body } of db.iterateStoredBodies()) {
      batch.push(
        parserPool.prose(body, selector).catch(() => extractProseText(body, selector)),
      );
      if (batch.length >= BATCH) await drain();
    }
    if (batch.length > 0) await drain();
    return agg.result();
  }

  async function launchCrawl(
    config: CrawlConfig,
    opts: {
      /** Re-fetch only these URLs (Re-Spider) instead of walking the site. */
      respiderSeeds?: string[];
      /**
       * Session to run under. Required from Electron menu callbacks: they
       * fire after the IPC handler has unwound, so AsyncLocalStorage is
       * gone and `currentSession()` would silently resolve to the primary
       * window's project instead of the one that was right-clicked.
       */
      session?: ProjectSession;
    } = {},
  ): Promise<void> {
    // Capture the launching window's session ONCE. The crawler outlives
    // this handler's AsyncLocalStorage context, so its hooks + listeners
    // are bound to `sess` rather than resolved via `currentSession()`.
    const sess = opts.session ?? currentSession();
    // The silence list rides on the config; mirror it into the project so
    // reader workers and exports see the same set the sidebar does.
    sess.getDb().applyCrawlConfigFlags(config);
    const previousCrawler = sess.activeCrawler;
    if (previousCrawler) {
      previousCrawler.stop();
      logger.log('info', 'crawler', 'Stopped previous crawl before starting a new one', undefined, sess.logTag);
    }
    // Reset per-session diagnostic dedup so a re-run after fixing the
    // environment can pop the dialog again if the same issue recurs.
    shownDiagnosticDialogs.clear();
    logger.log(
      'info',
      'crawler',
      opts.respiderSeeds
        ? `Re-Spider starting: ${opts.respiderSeeds.length} URL(s)`
        : `Crawl starting: ${config.startUrl} (scope=${config.scope}, maxDepth=${config.maxDepth}, maxUrls=${config.maxUrls}, concurrency=${config.maxConcurrency}, rps=${config.maxRps})`,
      undefined,
      sess.logTag,
    );
    freezeWatchdog.note(
      `[CRAWL] start ${opts.respiderSeeds ? `respider=${opts.respiderSeeds.length} ` : ''}` +
        `url=${config.startUrl} mode=${config.mode} scope=${config.scope} depth=${config.maxDepth} ` +
        `maxUrls=${config.maxUrls} concurrency=${config.maxConcurrency} rps=${config.maxRps} ` +
        `adaptiveSpeed=${config.adaptiveSpeed} ` +
        `timeout=${config.requestTimeoutMs}ms render=${config.renderingMode} ` +
        `robots=${config.respectRobotsTxt} crawlExternal=${config.crawlExternal} ` +
        `storeLinks=${config.storeInternalLinks}/${config.storeExternalLinks} ` +
        `imageProbe=${config.probeImageSizes}`,
    );
    const database = sess.getDb();
    database.setMeta('lastStartUrl', config.startUrl);
    // Persist the config so a crash-then-resume can rehydrate it
    // without the user re-entering anything, and so the project reopens
    // with these settings. Stored as JSON in `project_meta` since the
    // table is keyed by string. A crawl of a different site wipes
    // `project_meta` inside `start()`; `onProjectReset` below writes it
    // back after that wipe.
    let storedConfig: string | null = null;
    try {
      storedConfig = serializeConfigWithEncryptedSecrets(config);
      database.setMeta('lastCrawlConfig', storedConfig);
    } catch {
      /* never fatal */
    }
    sess.lastCrawlConfig = config;
    // The crawl is about to rewrite the working copy, and nothing on the
    // crawler's write path goes through `fireDataChanged`. Without this the
    // project never read as unsaved: closing after a crawl showed no
    // prompt, and the next launch wiped the scratch database with the
    // crawl in it.
    markDirty(sess);

    // V2 Faz 1 — Spin up the Playwright browser pool when JS rendering
    // is enabled. Pool start is lazy (Chromium launches on first
    // acquire) so HTTP-only crawls pay nothing. Dispose any previous
    // pool first; pool reuse across runs would carry over routes /
    // viewport from a config that may have changed.
    void disposeBrowserPool(sess);
    let renderHook:
      | ((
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
        }>)
      | undefined;
    if (config.renderingMode === 'js') {
      const blocked = new Set<string>();
      if (config.jsRender.blockResources.image) blocked.add('image');
      if (config.jsRender.blockResources.font) blocked.add('font');
      if (config.jsRender.blockResources.media) blocked.add('media');
      if (config.jsRender.blockResources.stylesheet) blocked.add('stylesheet');
      if (config.jsRender.blockResources.script) blocked.add('script');
      // Mobile device mode overrides the JS-render context so responsive
      // layouts render as the real mobile view (UA + mobile viewport + touch
      // + DPR), matching the mobile User-Agent the HTTP paths already use.
      const mobile = config.deviceMode === 'mobile';
      const pool = new BrowserPool({
        maxPages:
          config.jsRender.maxPages > 0
            ? config.jsRender.maxPages
            : Math.max(1, Math.min(8, config.maxConcurrency)),
        headless: config.jsRender.headless,
        viewport: mobile
          ? { width: MOBILE_VIEWPORT.width, height: MOBILE_VIEWPORT.height }
          : {
              width: config.jsRender.viewportWidth,
              height: config.jsRender.viewportHeight,
            },
        isMobile: mobile || undefined,
        deviceScaleFactor: mobile ? MOBILE_DEVICE_SCALE_FACTOR : undefined,
        userAgent: (mobile ? MOBILE_USER_AGENT : config.userAgent) || undefined,
        acceptLanguage: config.acceptLanguage || undefined,
        channel: config.jsRender.browserChannel || undefined,
        blockResourceTypes: blocked.size > 0 ? blocked : undefined,
        // Bug #2 — register once at context level. Setting it on
        // each page accumulated across reused slots; a long crawl
        // ran the snippet N times per navigation.
        prerenderJs: config.jsRender.prerenderJs || undefined,
        proxyUrl: effectiveProxyUrl(configuredProxyUrl(config)) || undefined,
      });
      sess.activeBrowserPool = pool;

      // V2 Faz 1 — Eagerly start the pool so we can detect a missing
      // Playwright browser BEFORE any URL hits the render hook.
      // Without this, the binary-missing error fires once per URL as
      // a "JS render threw" warning, spamming logs and never giving
      // the user a chance to install. Now: one prompt, install (if
      // accepted), retry once. If still missing, drop JS render for
      // this crawl and continue with text-only mode.
      try {
        await pool.start();
      } catch (err) {
        if (err instanceof PlaywrightBrowserMissingError) {
          logger.log(
            'warn',
            'crawler',
            'JS render disabled — Playwright browser binary missing. Prompting user to install.',
          );
          const installed = await offerPlaywrightInstall();
          if (installed) {
            try {
              // Pool's `closed` was never set; just retry start.
              await pool.start();
            } catch (retryErr) {
              logger.log(
                'error',
                'crawler',
                `JS render pool still failed after install: ${retryErr instanceof Error ? retryErr.message : String(retryErr)} — falling back to text mode for this crawl.`,
              );
              await disposeBrowserPool(sess);
              config = { ...config, renderingMode: 'text' };
              renderHook = undefined;
            }
          } else {
            logger.log(
              'warn',
              'crawler',
              'User declined Playwright install — falling back to text mode for this crawl.',
            );
            await disposeBrowserPool(sess);
            config = { ...config, renderingMode: 'text' };
            renderHook = undefined;
          }
        } else {
          logger.log(
            'error',
            'crawler',
            `Browser pool start failed: ${err instanceof Error ? err.message : String(err)} — falling back to text mode.`,
          );
          await disposeBrowserPool(sess);
          config = { ...config, renderingMode: 'text' };
          renderHook = undefined;
        }
      }
      const screenshotDir = activeScreenshotDir(sess);
      const wantsScreenshot = config.jsRender.screenshotMode !== 'none';
      const wantsMobile =
        config.jsRender.mobileScreenshot || config.jsRender.mobileUsability;
      renderHook = async (url: string, _urlId: number | null, signal: AbortSignal) => {
        if (!pool || pool.isClosed()) {
          return { ok: false, html: '', timingMs: 0, error: 'pool closed' };
        }
        let screenshotPaths: { fullpage?: string; fold?: string } | undefined;
        if (wantsScreenshot && screenshotDir) {
          try {
            mkdirSync(screenshotDir, { recursive: true });
          } catch {
            /* failure here just disables screenshot for this URL */
          }
          const stem = hashUrlStem(url);
          const mode = config.jsRender.screenshotMode;
          screenshotPaths = {};
          if (mode === 'fullpage' || mode === 'both') {
            screenshotPaths.fullpage = join(screenshotDir, `${stem}-fullpage.png`);
          }
          if (mode === 'fold' || mode === 'both') {
            screenshotPaths.fold = join(screenshotDir, `${stem}-fold.png`);
          }
        }
        const res = await renderUrl(
          url,
          pool,
          {
            timeoutMs: Math.max(5000, config.requestTimeoutMs),
            ajaxTimeoutMs: config.jsRender.ajaxTimeoutMs,
            waitSelector: config.jsRender.waitSelector || undefined,
            waitUntil: config.jsRender.waitUntil,
            screenshotMode: config.jsRender.screenshotMode,
            detectLcp: config.jsRender.lcpCandidate,
            detectA11y: config.jsRender.a11yAudit,
            discoverSpaRoutes: config.jsRender.spaRouting,
            screenshotPaths,
          },
          signal,
        );
        // Mobile pass — runs only when screenshot or usability is opted-in.
        // Reuses the same pool but flips viewport temporarily; the
        // function restores the previous size before releasing the page.
        let mobileScreenshotPath: string | undefined;
        let mobileUsability:
          | { ok: boolean; overflowPx: number; hasViewportMeta: boolean }
          | null = null;
        if (wantsMobile && pool && !pool.isClosed() && res.ok) {
          try {
            if (config.jsRender.mobileScreenshot && screenshotDir) {
              const stem = hashUrlStem(url);
              const path = join(screenshotDir, `${stem}-mobile.png`);
              const mobileRes = await renderUrl(
                url,
                pool,
                {
                  timeoutMs: Math.max(5000, config.requestTimeoutMs),
                  ajaxTimeoutMs: Math.min(config.jsRender.ajaxTimeoutMs, 1000),
                  waitUntil: config.jsRender.waitUntil,
                  screenshotMode: 'fold',
                  screenshotPaths: { fold: path },
                  // Bug #1 — actually use a mobile viewport so the PNG
                  // matches the column name. Without this, the file
                  // was a duplicate of the desktop above-the-fold.
                  viewport: { width: 375, height: 667 },
                },
                signal,
              );
              if (mobileRes.ok && mobileRes.screenshots?.fold) {
                mobileScreenshotPath = mobileRes.screenshots.fold;
              }
            }
            if (config.jsRender.mobileUsability) {
              const audit = await auditMobileUsability(
                url,
                pool,
                {
                  timeoutMs: Math.max(5000, config.requestTimeoutMs),
                  waitUntil: config.jsRender.waitUntil,
                },
                signal,
              );
              if (audit) {
                mobileUsability = {
                  ok: audit.ok,
                  overflowPx: audit.overflowPx,
                  hasViewportMeta: audit.hasViewportMeta,
                };
              }
            }
          } catch (err) {
            logger.log(
              'debug',
              'crawler',
              `mobile pass failed for ${url}: ${err instanceof Error ? err.message : String(err)}`,
            );
          }
        }
        const screenshots =
          res.screenshots || mobileScreenshotPath
            ? {
                ...(res.screenshots ?? {}),
                ...(mobileScreenshotPath ? { mobile: mobileScreenshotPath } : {}),
              }
            : undefined;
        return {
          ok: res.ok,
          html: res.html,
          timingMs: res.timingMs,
          error: res.error,
          screenshots,
          lcp: res.lcp ?? null,
          mobileUsability,
          a11y: res.a11y ?? null,
          spaRoutes: res.spaRoutes,
          navigatedTo: res.navigatedTo ?? null,
        };
      };
    }

    const crawler = new Crawler(config, database, {
      setOp: (op: string) => freezeWatchdog.setMainOp(op),
      parseHtml: parseHtmlViaPool,
      writeFetchedUrl: (payload) => writeFetchedUrlViaPool(sess, payload),
      recomputeIssues: (defs) => recomputeIssuesViaPool(sess, defs),
      runDbPass: (method) => runDbPassViaPool(sess, method),
      dbCall: (method, args) => dbCallViaPool(sess, method, args),
      readWebhookCounts: () => webhookCountsFor(sess),
      renderUrl: renderHook,
      respiderSeeds: opts.respiderSeeds,
      onProjectReset: () => {
        // The reset wiped `project_meta`, including the start URL written
        // above — without it the report, sitemap, MCP and Auto Compare
        // describe a site with no address.
        try {
          database.setMeta('lastStartUrl', config.startUrl);
          if (storedConfig !== null) database.setMeta('lastCrawlConfig', storedConfig);
        } catch {
          /* never fatal */
        }
      },
    });
    sess.activeCrawler = crawler;
    // The crawler's first frame waits for a database pass. Until it came, the
    // previous crawl's last frame stood here, and an agent polling right
    // after start_crawl took its `running: false` for the end of this crawl.
    sess.latestProgress = {
      discovered: 0,
      crawled: 0,
      failed: 0,
      pending: 0,
      currentDepth: 0,
      urlsPerSecond: 0,
      elapsedMs: 0,
      avgResponseTimeMs: 0,
      running: true,
      paused: false,
      startUrl: config.startUrl,
    };
    sess.latestCrawlError = null;
    attachCrawlerListeners(crawler, sess);
    crawler.on('done', () => {
      // Best-effort dispose — keeps Chromium from lingering after a
      // crawl ends. Pool is recreated on next JS-mode launch.
      void disposeBrowserPool(sess);
    });
    crawler.on('error', () => {
      void disposeBrowserPool(sess);
    });
    // Safety net for anything start() might still throw: surface it
    // through the normal 'error' listener path (log + crawlError IPC +
    // lease release) and drop the power-save blocker, instead of dying
    // as an unhandledRejection that leaves the UI pinned to "Running".
    crawler.start().catch((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      crawler.emit('error', `Crawl aborted by unexpected error: ${msg}`);
      releaseCrawlPowerBlocker(crawler);
      // It may have died before its own final frame.
      if (sess.activeCrawler === crawler && sess.latestProgress?.running) {
        sess.latestProgress = { ...sess.latestProgress, running: false };
        sess.send(IPC.crawlProgress, sess.latestProgress);
      }
    });
    // A new crawl joined the pool — reshare the global concurrency budget
    // across every live crawl so parallel agents don't oversubscribe.
    rebalanceGlobalConcurrency();
  }

  /**
   * Re-Spider a specific set of URLs, whether or not a crawl is running.
   *
   * With a live crawl the URLs are simply pushed back onto its queue. With
   * none — the normal case once a crawl has finished — a crawler is spun
   * up for just those URLs. That path is why Re-Spider is no longer gated
   * on "start a crawl first": re-reading a page the user believes has
   * changed is the exact moment they do NOT want to re-crawl the site.
   *
   * The config is reconstructed from whatever the project last ran with,
   * so a re-spider honours the same scope, timeouts, rendering mode and
   * auth as the crawl that produced the rows. `startUrl` is pinned to the
   * project's recorded seed: a mismatch there is what tells `Crawler` a
   * different site is being crawled, and the re-spider must never read as
   * one.
   */
  /** project_meta key for one integration's per-project settings blob. */
  function integrationSettingsKey(id: string): string {
    return `integrationSettings:${id}`;
  }

  /** Read one integration's stored settings blob (or null). */
  function readIntegrationSettings(
    id: string,
  ): Record<string, unknown> | null {
    const raw = getDb().getMeta(integrationSettingsKey(id));
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as unknown;
      return parsed && typeof parsed === 'object'
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }

  /** Merge-save one integration's settings blob; returns the merged result. */
  function writeIntegrationSettings(
    id: string,
    settings: Record<string, unknown>,
  ): Record<string, unknown> {
    const merged = { ...(readIntegrationSettings(id) ?? {}), ...settings };
    getDb().setMeta(integrationSettingsKey(id), JSON.stringify(merged));
    return merged;
  }

  /** Resolve the effective GSC settings (defaults + stored overrides). */
  function resolveGscSettings(): GscIntegrationSettings {
    return {
      ...defaultGscSettings(),
      ...(readIntegrationSettings('gsc') ?? {}),
    } as GscIntegrationSettings;
  }

  /** Resolve the effective GA4 settings (defaults + stored overrides). */
  function resolveGa4Settings(): Ga4IntegrationSettings {
    return {
      ...defaultGa4Settings(),
      ...(readIntegrationSettings('ga4') ?? {}),
    } as Ga4IntegrationSettings;
  }

  /**
   * Which linked Google account a call should act on. An explicit id from
   * the caller wins, then the project's stored choice, then the first
   * linked account (what every pre-multi-account project means).
   *
   * Also folds in the legacy-row adoption: the first time an account is
   * resolved for an integration, any rows still tagged `account_id = ''`
   * — written before multi-account existed — are relabelled to it, so an
   * upgraded project keeps the data it already pulled.
   */
  /** Account + URL-matching context the dataset exports (Search Console,
   *  GA4, Metrica) read with — the same resolution the tabs' query handlers use,
   *  so an exported sheet matches what the tab shows. */
  function datasetExportContext(): DatasetExportContext {
    const gsc = resolveGscSettings();
    return {
      gscAccountId: resolveGoogleAccount('gsc'),
      ga4AccountId: resolveGoogleAccount('ga4'),
      metricaCounterId: resolveMetricaSettings().counterId,
      gscMatchSlash: gsc.matchSlash,
      gscMatchCase: gsc.matchCase,
    };
  }

  function resolveGoogleAccount(
    integrationId: 'gsc' | 'ga4',
    requested?: string,
  ): string {
    const stored =
      integrationId === 'gsc'
        ? resolveGscSettings().accountId
        : resolveGa4Settings().accountId;
    const accountId = resolveAccountId(integrationId, requested || stored) ?? '';
    if (accountId) adoptLegacyRowsOnce(integrationId, accountId);
    return accountId;
  }

  /**
   * `project_meta` key holding the last pull's metadata for one account.
   * Pre-multi-account projects stored it under the bare base key; that
   * row is moved across during legacy adoption.
   */
  function googleMetaKey(base: string, accountId: string): string {
    return accountId ? `${base}:${accountId}` : base;
  }

  /** Projects whose legacy rows have already been adopted this session. */
  const legacyAdopted = new Set<string>();

  function adoptLegacyRowsOnce(
    integrationId: 'gsc' | 'ga4',
    accountId: string,
  ): void {
    const sess = currentSession();
    const marker = `${sess.currentProjectPath || 'default'}:${integrationId}:${accountId}`;
    if (legacyAdopted.has(marker)) return;
    legacyAdopted.add(marker);
    try {
      const db = sess.getDb();
      const tables =
        integrationId === 'gsc'
          ? ['gsc_results', 'gsc_inspection_results']
          : ['ga4_results'];
      let moved = 0;
      for (const table of tables) {
        moved += db.adoptLegacyGoogleRows(table, accountId);
      }
      // Move the matching fetch-meta row so the tab's context line
      // ("property · range · fetched N ago") survives the upgrade too.
      const metaBase = integrationId === 'gsc' ? 'gscFetchMeta' : 'ga4FetchMeta';
      const legacyMeta = db.getMeta(metaBase);
      if (legacyMeta && !db.getMeta(googleMetaKey(metaBase, accountId))) {
        db.setMeta(googleMetaKey(metaBase, accountId), legacyMeta);
      }
      if (moved > 0) {
        logger.log(
          'info',
          integrationId,
          `Adopted ${moved} pre-multi-account row(s) into the connected account`,
        );
      }
    } catch (err) {
      logger.log(
        'warn',
        integrationId,
        `legacy row adoption skipped: ${(err as Error).message}`,
      );
    }
  }

  async function launchRespider(sess: ProjectSession, urls: string[]): Promise<void> {
    if (urls.length === 0) return;
    const db = sess.getDb();
    // Clear stale markers on exactly these rows so the green flags that
    // come back describe this re-spider, not an earlier one.
    db.clearChangedFlagsForUrls(urls);

    const live = sess.activeCrawler;
    if (live && live.isRunning) {
      for (const u of urls) live.requeueUrl(u);
      fireDataChanged(sess);
      return;
    }

    let config = sess.lastCrawlConfig;
    if (!config) {
      const stored = db.getMeta('lastCrawlConfig');
      if (stored) {
        const parsed = parseConfigWithEncryptedSecrets(stored);
        if (parsed) config = parsed as CrawlConfig;
      }
    }
    const seed = db.getMeta('startUrl') ?? urls[0]!;
    // Spider mode explicitly: a project last run in List or Sitemap mode
    // would otherwise send `start()` down a fixed-URL path that ignores
    // the re-spider seeds entirely.
    const respiderConfig: CrawlConfig = {
      ...(config ?? DEFAULT_CRAWL_CONFIG),
      mode: 'spider',
      startUrl: seed,
    };
    await launchCrawl(respiderConfig, { respiderSeeds: urls, session: sess });
  }

  /**
   * Stable 16-char hex stem derived from the URL. Used as the screenshot
   * filename prefix so re-crawls overwrite the previous capture instead
   * of accumulating files.
   */
  function hashUrlStem(url: string): string {
    return createHash('sha1').update(url).digest('hex').slice(0, 16);
  }

  async function disposeBrowserPool(sess: ProjectSession): Promise<void> {
    const p = sess.activeBrowserPool;
    if (!p) return;
    sess.activeBrowserPool = null;
    try {
      await p.close();
    } catch (err) {
      logger.log(
        'warn',
        'crawler',
        `Browser pool close failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  registerHandle(IPC.crawlStart, async (_e, config: CrawlConfig) => {
    await launchCrawl(config);
  });

  registerHandle(IPC.crawlStop, () => {
    freezeWatchdog.note('[CRAWL] stop requested by user');
    const sess = currentSession();
    if (sess.activeCrawler) {
      sess.activeCrawler.stop();
    } else if (sess.latestProgress?.running) {
      // No crawler to stop, yet the renderer still thinks one is live —
      // it missed the terminal progress frame. Re-send it rather than
      // no-op, so Stop always gets the UI back to an idle state instead
      // of appearing frozen.
      const p: CrawlProgress = {
        ...sess.latestProgress,
        running: false,
        paused: false,
      };
      sess.latestProgress = p;
      sess.send(IPC.crawlProgress, p);
    }
    void disposeBrowserPool(sess);
  });

  registerHandle(IPC.crawlPause, () => {
    freezeWatchdog.note('[CRAWL] pause requested by user');
    currentSession().activeCrawler?.pause();
  });

  registerHandle(IPC.crawlResume, () => {
    freezeWatchdog.note('[CRAWL] resume requested by user');
    currentSession().activeCrawler?.resume();
  });

  registerHandle(IPC.crawlSetAdaptiveSpeed, (_e, enabled: unknown) => {
    currentSession().activeCrawler?.setAdaptiveSpeed(enabled === true);
  });

  // Expose the same primitives to the MCP bridge so external agents
  // (Claude Code, etc.) can drive Start/Stop/Pause/Resume through the
  // exact same code path the renderer does.
  // Generic MCP action dispatch table — kebab-case names map to closures
  // that perform actions. Each closure reuses the same util functions as
  // the desktop's IPC handlers, but skips the user dialog popups (MCP
  // requires explicit `filePath`'s instead of blocking the agent on a
  // file picker). Validation is intentionally light — the bridge layer
  // already requires an authenticated request, and a misshapen payload
  // throws which the bridge wraps into a 500 with the underlying error
  // message. The MCP tool definitions on the other side enforce schema.
  // Resolve the target URL list for a batch-fetch action (pagespeed-run /
  // ai-run / seo-run): an explicit `urls` array wins; otherwise pull from
  // the active project by `category` (+ optional `search`), capped by
  // `limit` (default 100, max 5000). `truncated` flags when the category
  // matched more rows than the cap.
  function resolveActionUrls(input: {
    urls?: unknown;
    category?: unknown;
    search?: unknown;
    limit?: unknown;
  }): { urls: string[]; truncated: boolean } {
    // An empty list means no URLs. It must not fall through to the category
    // default, which is every page.
    if (Array.isArray(input.urls)) {
      const explicit = input.urls.filter(
        (u): u is string => typeof u === 'string' && u.length > 0,
      );
      return { urls: Array.from(new Set(explicit)), truncated: false };
    }
    const category = agentCategory(input.category) ?? 'all';
    const search = typeof input.search === 'string' ? input.search : undefined;
    const limit =
      typeof input.limit === 'number' && Number.isFinite(input.limit)
        ? Math.max(1, Math.min(5000, Math.floor(input.limit)))
        : 100;
    const { rows, total } = getDb().queryUrls({
      category,
      search,
      limit,
      offset: 0,
    });
    const urls = Array.from(
      new Set(
        rows
          .map((r) => r.url)
          .filter((u): u is string => typeof u === 'string' && u.length > 0),
      ),
    );
    return { urls, truncated: total > urls.length };
  }

  const mcpActions: Record<string, (input: unknown) => Promise<unknown>> = {
    'crawl-add-url': async (input) => {
      const url = (input as { url?: string }).url ?? '';
      const addCrawler = currentSession().activeCrawler;
      if (!addCrawler) return { accepted: false, reason: 'no-active-crawl' };
      const accepted = addCrawler.enqueueManual(url);
      return { accepted };
    },

    'export-csv': async (input) => {
      const i = input as ExportCsvInput;
      const filePath = assertMcpExportPath(i.filePath);
      const { rowsWritten } = await exportUrlsToCsv(getDb(), filePath, {
        selectedIds: i.selectedIds,
        category: agentCategory(i.category),
      });
      return { filePath, rowsWritten };
    },

    'export-json': async (input) => {
      const i = input as ExportJsonInput;
      const filePath = assertMcpExportPath(i.filePath);
      const { rowsWritten } = await exportUrlsToJson(getDb(), filePath, {
        selectedIds: i.selectedIds,
        pretty: i.pretty,
        category: agentCategory(i.category),
      });
      return { filePath, rowsWritten };
    },

    'export-xml': async (input) => {
      const i = input as ExportXmlInput;
      const filePath = assertMcpExportPath(i.filePath);
      const { rowsWritten } = await exportUrlsToXml(getDb(), filePath, {
        selectedIds: i.selectedIds,
        category: agentCategory(i.category),
      });
      return { filePath, rowsWritten };
    },

    'export-html-report': async (input) => {
      const i = input as ExportHtmlReportInput;
      const filePath = assertMcpExportPath(i.filePath);
      const result = await exportHtmlReport(getDb(), filePath, {
        startUrl: getDb().getMeta('lastStartUrl') ?? '',
        branding: readReportBranding(),
      });
      return { filePath: result.filePath, bytesWritten: result.bytesWritten };
    },

    'sitemap-generate': async (input) => {
      const i = input as SitemapGenerateInput;
      const filePath = assertMcpExportPath(i.filePath);
      return exportSitemap(getDb(), filePath, {
        variant: i.variant,
        gzip: i.gzip,
        splitAtUrlCount: i.splitAtUrlCount,
        baseUrl: getDb().getMeta('lastStartUrl') ?? undefined,
      });
    },

    'sitemap-validate': async (input) => {
      const i = input as SitemapValidateInput;
      if (!i.url) throw new Error('url is required.');
      const ac = new AbortController();
      const timeout = setTimeout(() => ac.abort(), 30_000);
      try {
        const ua = i.userAgent || DEFAULT_CRAWL_CONFIG.userAgent;
        const result = await fetchSitemaps([i.url], {
          userAgent: ua,
          signal: ac.signal,
          timeoutMs: 30_000,
          maxUrls: 100_000,
          maxDepth: 3,
        });
        const lastmodSamples = result.entries
          .slice(0, 50)
          .map((e) => e.lastmod ?? '')
          .filter(Boolean)
          .slice(0, 10);
        const validation = validateSitemap({
          urlCount: result.entries.length,
          fileBytes: 0,
          lastmodSamples,
        });
        return {
          url: i.url,
          sitemapsTried: result.sitemapsTried,
          sitemapsParsed: result.sitemapsParsed,
          errors: result.errors,
          urlCount: result.entries.length,
          truncated: result.truncated,
          findings: validation.findings,
          lastmodSamples,
        };
      } finally {
        clearTimeout(timeout);
      }
    },

    'robots-test': async (input) => {
      const i = input as RobotsTestInput;
      if (!i.url || !i.userAgent) {
        throw new Error('url and userAgent are required.');
      }
      return testUrlAgainstRobots(i.url, i.userAgent, i.customRobots);
    },

    'robots-validate': async (input) => {
      const text = typeof (input as { text?: string }).text === 'string'
        ? (input as { text: string }).text
        : '';
      return validateRobotsTxt(text);
    },

    'compare-load': async (input) => {
      const i = input as CompareLoadInput;
      if (!i.filePath) throw new Error('filePath is required (MCP cannot open dialogs).');
      if (isAppDatabasePath(i.filePath)) {
        throw new BridgeRequestError({
          error: 'invalid-project-path',
          message: `${i.filePath} is a database the app itself is working in. Compare with a saved .seoproject.`,
        });
      }
      // Same path as the IPC handler: a private working copy, so the
      // compared file is never created, migrated or locked.
      const summary = await withCompareSource(i.filePath, (otherDb) =>
        compareCrawls(getDb(), otherDb),
      );
      return {
        filePath: i.filePath,
        totalA: summary.totalA,
        totalB: summary.totalB,
        counts: summary.counts,
        samples: summary.samples,
      };
    },

    'schedule-get': async () => {
      return getSchedule(schedulerStore, currentSession().currentProjectPath);
    },

    'schedule-set': async (input) => {
      const spec = (input as { spec?: ScheduleSpec | null }).spec ?? null;
      return setSchedule(schedulerStore, currentSession().currentProjectPath, spec);
    },

    'report-top-words': async (input) => {
      const i = (input ?? {}) as TopWordsInput;
      return computeTopWords({
        limit: i.limit ?? 100,
        minLength: i.minLength ?? 3,
        locale: i.locale ?? 'all',
        includeBody: i.includeBody === true,
      });
    },

    // ---- Faz 0.5 Increment 3 — URL mutation, exports, config, integrations, project file ----

    'respider-urls': async (input) => {
      // Mirrors the URL-bulk context menu's "Re-Spider" item. A live
      // crawl absorbs the URLs into its queue; with no crawl running a
      // crawler is started for exactly these URLs, so an agent can
      // refresh a page without re-crawling the site.
      const ids = (input as { urlIds?: number[] }).urlIds ?? [];
      if (!Array.isArray(ids) || ids.length === 0) {
        throw new Error('urlIds is required (non-empty array).');
      }
      const sess = currentSession();
      const urls = sess.getDb().getUrlsByIds(ids);
      if (urls.length === 0) throw new Error('None of these ids exist in this project.');
      const wasRunning = sess.activeCrawler?.isRunning === true;
      await launchRespider(sess, urls);
      fireDataChanged();
      return { marked: urls.length, requeued: urls.length, hasActiveCrawl: wasRunning };
    },

    'remove-urls': async (input) => {
      const ids = (input as { urlIds?: number[] }).urlIds ?? [];
      if (!Array.isArray(ids) || ids.length === 0) {
        throw new Error('urlIds is required (non-empty array).');
      }
      const removed = getDb().getUrlsByIds(ids).length;
      getDb().deleteUrls(ids);
      fireDataChanged();
      return { removed };
    },

    'data-delete-by-domain': async (input) => {
      const domain = (input as { domain?: string }).domain ?? '';
      if (!domain.trim()) throw new Error('domain is required.');
      const result = getDb().deleteByDomain(domain.trim().toLowerCase());
      fireDataChanged();
      return result;
    },

    'export-broken-links': async (input) => {
      const i = input as {
        filePath?: string;
        internal?: 'all' | 'internal' | 'external';
        search?: string;
      };
      const filePath = assertMcpExportPath(i.filePath);
      const { rowsWritten } = await exportBrokenLinksToCsv(getDb(), filePath, {
        internal: i.internal ?? 'all',
        search: i.search,
      });
      return { filePath, rowsWritten };
    },

    'export-images': async (input) => {
      const i = input as {
        filePath?: string;
        missingAltOnly?: boolean;
        emptyAltOnly?: boolean;
        missingTitleOnly?: boolean;
        duplicateAltOnly?: boolean;
        search?: string;
        minByteSize?: number;
      };
      const filePath = assertMcpExportPath(i.filePath);
      const { rowsWritten } = await exportImagesToCsv(getDb(), filePath, {
        missingAltOnly: i.missingAltOnly,
        emptyAltOnly: i.emptyAltOnly,
        missingTitleOnly: i.missingTitleOnly,
        duplicateAltOnly: i.duplicateAltOnly,
        search: i.search,
        minByteSize: typeof i.minByteSize === 'number' ? i.minByteSize : undefined,
      });
      return { filePath, rowsWritten };
    },

    'export-tabular': async (input) => {
      const i = input as ExportTabularInput;
      // CSV / JSON / XML write one file per section into a folder.
      const filePath = assertMcpExportPath(i.filePath, { folder: i.format !== 'xlsx' });
      return exportTabular(getDb(), filePath, {
        format: i.format,
        sections: i.sections.map((s) =>
          s.category ? { ...s, category: agentCategory(s.category) } : s,
        ),
        columns: i.columns,
        selectedIds: i.selectedIds,
        search: i.search,
        filter: i.filter,
        datasetContext: datasetExportContext(),
      });
    },

    'get-crawl-config': async () => {
      // Mirrors what the renderer hydrates from prefs at boot — the
      // current saved `currentSession().lastCrawlConfig` if present, else the factory
      // default. Lets an agent see what's saved before calling
      // `start_crawl` without overrides.
      // Secrets are blanked — see `configForAgent`.
      return configForAgent(currentSession().lastCrawlConfig ?? { ...DEFAULT_CRAWL_CONFIG });
    },

    'set-crawl-config': async (input) => {
      // Persists the supplied CrawlConfig as the "last used" — the next
      // `start_crawl` call without overrides will use this. Whitelist
      // is intentionally loose (full CrawlConfig) because the desktop's
      // Settings dialog has dozens of fields and gating MCP narrower
      // than the UI would be arbitrary. The crawler itself validates
      // ranges at launch time; field *types* are checked here, because a
      // client may send undeclared values as strings ("false" is truthy).
      const cfg = coerceAgentConfig(input);
      const next = keepStoredSecrets(
        { ...DEFAULT_CRAWL_CONFIG, ...cfg },
        currentSession().lastCrawlConfig,
      );
      assertRunnableConfig(next);
      currentSession().lastCrawlConfig = next;
      try {
        getDb().setMeta(
          'lastCrawlConfig',
          serializeConfigWithEncryptedSecrets(currentSession().lastCrawlConfig!),
        );
      } catch {
        /* non-fatal — config still set in memory */
      }
      return { ok: true, config: configForAgent(currentSession().lastCrawlConfig!) };
    },

    'url-rewrite-preview': async (input) => {
      const i = input as UrlRewritePreviewInput;
      const errors: Array<{ pattern: string; error: string }> = [];
      const compiled = compileUrlRegexRewrites(i.urlRegexRewrites, (p, err) =>
        errors.push({ pattern: p, error: err }),
      );
      let result: string | null = null;
      let parseError: string | undefined;
      try {
        result = normalizeUrl(i.url, undefined, {
          stripWww: i.stripWww,
          forceHttps: i.forceHttps,
          lowercasePath: i.lowercasePath,
          trailingSlash: i.trailingSlash,
          keepQueryParams: i.keepQueryParams,
          regexRewrites: compiled,
        });
        if (result === null) parseError = 'URL failed to parse or rewrite produced an invalid URL';
      } catch (err) {
        parseError = err instanceof Error ? err.message : String(err);
      }
      return { result, regexErrors: errors, parseError };
    },

    'extraction-preview': async (input) => {
      // Same shape as the IPC `extraction:preview` handler — fetches
      // the URL once and runs rules against it. Used by the Settings →
      // Custom Extraction "Preview" button on the desktop; exposed
      // here so an agent can iterate on selectors without a full crawl.
      const i = input as ExtractionPreviewInput;
      if (!i.url) return { ok: false, error: 'URL is required' };
      let parsed: URL;
      try {
        parsed = new URL(i.url);
      } catch {
        return { ok: false, error: 'Invalid URL' };
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { ok: false, error: 'Only http(s) URLs supported' };
      }
      const userAgent = (i.userAgent ?? '').trim() || 'FreeCrawl SEO Tool (extraction preview)';
      const acceptLanguage = (i.acceptLanguage ?? '').trim() || 'en';
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15_000);
      const startedAt = Date.now();
      let response: Response | null = null;
      try {
        response = (await undiciFetch(parsed.href, {
          method: 'GET',
          redirect: 'follow',
          headers: {
            'User-Agent': userAgent,
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': acceptLanguage,
          },
          signal: controller.signal,
        })) as unknown as Response;
      } catch (err) {
        clearTimeout(timer);
        return {
          ok: false,
          error: controller.signal.aborted
            ? 'Fetch timed out after 15s'
            : `Fetch failed: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
      clearTimeout(timer);
      const bodyText = await response.text();
      const results = previewExtractionRules(bodyText, i.rules ?? []).map((r) => ({
        name: r.name,
        value: r.value,
        ...(r.error !== undefined && { error: r.error }),
      }));
      return {
        ok: true,
        statusCode: response.status,
        finalUrl: response.url || parsed.href,
        contentType: response.headers.get('content-type') ?? '',
        byteSize: Buffer.byteLength(bodyText, 'utf8'),
        fetchMs: Date.now() - startedAt,
        results,
      };
    },

    'graph-snapshot': async (input) => {
      const i = (input ?? {}) as { nodeLimit?: number };
      return getDb().graphSnapshot(i.nodeLimit ?? 5000);
    },

    'crawl-path': async (input) => {
      const i = (input ?? {}) as { urlId?: number; url?: string };
      const id = i.urlId ?? (typeof i.url === 'string' ? getDb().findUrlId(i.url) : null);
      if (id === null || !getDb().getUrlRowById(id)) {
        throw new BridgeRequestError({
          error: 'bad-request',
          message: `URL not found in this project: ${i.url ?? i.urlId ?? '(pass url or urlId)'}`,
        });
      }
      return getDb().crawlPath(id);
    },

    // ---- Faz 0.5 Increment 4 — Integration fetch triggers (simple ones). ----
    // GSC and GA4 fetches are single blocking API calls, no progress
    // streaming — safe to expose to MCP. PSI / AI / SEO have multi-URL
    // batches with progress events + cancellation flags; those stay
    // desktop-only until a polling tool pattern is designed.

    'gsc-list-sites': async (input) => {
      try {
        const account = resolveGoogleAccount(
          'gsc',
          (input as { accountId?: string } | undefined)?.accountId,
        );
        return { ok: true, error: null, sites: await listSites(account) };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
          sites: [],
        };
      }
    },

    'gsc-fetch': async (input) => {
      // Mirrors the desktop's `gsc:fetch` IPC handler exactly — same
      // window-end-lags-by-2-days logic so the date range only covers
      // data Search Console has actually published.
      const i = input as GscFetchInput;
      if (!i.property) {
        return {
          ok: false,
          error: 'property is required (e.g. "sc-domain:example.com").',
          rowCount: 0,
          meta: null,
        };
      }
      const days = (i.days ?? 28) as 7 | 28 | 90;
      const isoDate = (d: Date): string => d.toISOString().slice(0, 10);
      const end = new Date(Date.now() - 2 * 86_400_000);
      const start = new Date(end.getTime() - (days - 1) * 86_400_000);
      const startDate = isoDate(start);
      const endDate = isoDate(end);
      const runDb = getDb();
      const accountId = resolveGoogleAccount('gsc', i.accountId);
      try {
        const rows = await querySearchAnalytics(
          i.property,
          startDate,
          endDate,
          {},
          accountId,
        );
        const fetchedAt = new Date().toISOString();
        runDb.replaceGscResults(rows, fetchedAt, accountId);
        const meta = {
          property: i.property,
          startDate,
          endDate,
          fetchedAt,
          rowCount: rows.length,
        };
        runDb.setMeta(googleMetaKey('gscFetchMeta', accountId), JSON.stringify(meta));
        fireDataChanged();
        return { ok: true, error: null, rowCount: rows.length, meta };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
          rowCount: 0,
          meta: null,
        };
      }
    },

    'metrica-list-counters': () => runMetricaListCounters(),

    // Non-blocking like pagespeed-run: a pull with retries can outlast the
    // MCP server's 5-minute header wait. The agent polls fetch-progress
    // (kind "metrica") and may fetch-cancel.
    'metrica-fetch': async (input) => {
      const i = (input ?? {}) as Partial<MetricaFetchInput>;
      const run = currentSession().fetchRuns.metrica;
      const alreadyRunning = run.active;
      const pending = runMetricaFetch({
        counterId: String(i.counterId ?? ''),
        counterName: typeof i.counterName === 'string' ? i.counterName : '',
        days: (i.days ?? 28) as MetricaFetchInput['days'],
      });
      if (alreadyRunning || !run.active) {
        // Rejected before it started (bad input, no token, already running).
        const result = await pending;
        return { started: false, reason: result.error, state: run.snapshot };
      }
      void pending;
      return { started: true, state: run.snapshot };
    },

    'ga4-list-properties': async (input) => {
      try {
        const account = resolveGoogleAccount(
          'ga4',
          (input as { accountId?: string } | undefined)?.accountId,
        );
        return {
          ok: true,
          error: null,
          properties: await ga4ListProperties(account),
        };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
          properties: [],
        };
      }
    },

    'ga4-fetch': async (input) => {
      // Mirrors the desktop's `ga4:fetch` IPC handler exactly — GA4 data
      // is near-realtime so the range ends at today (unlike GSC's 2-day lag).
      const i = input as Ga4FetchInput;
      if (!i.property) {
        return {
          ok: false,
          error: 'property is required (e.g. "properties/123456").',
          rowCount: 0,
          meta: null,
        };
      }
      const days = (i.days ?? 28) as 7 | 28 | 90;
      const isoDate = (d: Date): string => d.toISOString().slice(0, 10);
      const end = new Date();
      const start = new Date(end.getTime() - (days - 1) * 86_400_000);
      const startDate = isoDate(start);
      const endDate = isoDate(end);
      const runDb = getDb();
      const accountId = resolveGoogleAccount('ga4', i.accountId);
      try {
        const rows = await ga4RunReport(
          i.property,
          startDate,
          endDate,
          accountId,
        );
        const fetchedAt = new Date().toISOString();
        runDb.replaceGa4Results(rows, fetchedAt, accountId);
        const meta = {
          property: i.property,
          propertyName: i.propertyName || i.property,
          startDate,
          endDate,
          fetchedAt,
          rowCount: rows.length,
        };
        runDb.setMeta(googleMetaKey('ga4FetchMeta', accountId), JSON.stringify(meta));
        fireDataChanged();
        return { ok: true, error: null, rowCount: rows.length, meta };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
          rowCount: 0,
          meta: null,
        };
      }
    },

    'google-auth-status': async (input) => {
      const id = (input as { integrationId?: string }).integrationId ?? '';
      if (!id) throw new Error('integrationId is required (e.g. "gsc" or "ga4").');
      const state = getAuthState(id);
      // `state.email` is the first-linked account, not necessarily the one
      // this project pulls with — an agent reading it saw the "Default"
      // account even after the user had switched under Settings →
      // Integrations. Report the effective account alongside. Resolving
      // it needs an open project; without one the field is simply null.
      let activeAccountId: string | null = null;
      if (id === 'gsc' || id === 'ga4') {
        try {
          activeAccountId = resolveGoogleAccount(id) || null;
        } catch {
          activeAccountId = null;
        }
      }
      const active = activeAccountId
        ? (state.accounts.find((a) => a.accountId === activeAccountId) ?? null)
        : null;
      return { ...state, activeAccountId, activeEmail: active?.email ?? null };
    },

    'google-account-set': async (input) => {
      // The desktop stores the chosen account in the project's integration
      // settings (Settings → Integrations); this is the same write, reached
      // from MCP. Accepts the opaque id or the address, since an agent
      // usually only has the latter from `google-auth-status`.
      const i = (input ?? {}) as { integrationId?: unknown; accountId?: unknown };
      const id = typeof i.integrationId === 'string' ? i.integrationId : '';
      if (id !== 'gsc' && id !== 'ga4') {
        throw new Error('integrationId must be "gsc" or "ga4".');
      }
      const requested = typeof i.accountId === 'string' ? i.accountId.trim() : '';
      if (!requested) throw new Error('accountId is required (an account id or email).');
      const match = listAccounts(id).find(
        (a) => a.accountId === requested || (a.email !== null && a.email === requested),
      );
      if (!match) {
        throw new Error(
          `No ${id} account "${requested}" is connected — google_auth_status lists the ` +
            'linked accounts; new ones are connected under Settings → Integrations.',
        );
      }
      writeIntegrationSettings(id, { accountId: match.accountId });
      fireDataChanged();
      return {
        ok: true,
        integrationId: id,
        activeAccountId: match.accountId,
        activeEmail: match.email,
      };
    },

    // ---- Faz 0.5 Increment 5 — slow batch-fetch triggers (PSI / AI /
    // SEO). Non-blocking: each *-run kicks off the shared run-job WITHOUT
    // awaiting it (the job populates its snapshot synchronously before its
    // first await, so the response below is accurate) and returns at once.
    // The agent polls `fetch-progress` and may `fetch-cancel`. This
    // mirrors crawl start / progress / stop — the MCP wire protocol can't
    // stream, so the same poll model is reused.

    'pagespeed-run': async (input) => {
      const i = (input ?? {}) as {
        urls?: unknown;
        category?: unknown;
        search?: unknown;
        limit?: unknown;
        strategy?: unknown;
      };
      // MCP is primary-bound (runInPrimarySession), so this reads the primary
      // window's slot — the same one `runPagespeedJob` writes below.
      const run = currentSession().fetchRuns.pagespeed;
      if (run.active) {
        return {
          started: false,
          reason:
            'A PageSpeed run is already in progress — poll get_fetch_progress or cancel_fetch first.',
          state: run.snapshot,
        };
      }
      const { urls, truncated } = resolveActionUrls(i);
      if (urls.length === 0) {
        return {
          started: false,
          reason:
            'No URLs matched — pass an explicit `urls` array or a `category` that has rows in this project.',
          state: run.snapshot,
        };
      }
      const strategy =
        i.strategy === 'desktop'
          ? ('desktop' as const)
          : i.strategy === 'both'
            ? ('both' as const)
            : ('mobile' as const);
      void runPagespeedJob({ urls, strategy }).catch((err) => {
        logger.log(
          'error',
          'pagespeed',
          `MCP-triggered run failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      });
      return {
        started: run.active,
        total: run.snapshot.total,
        truncated,
        state: run.snapshot,
      };
    },

    'crux-run': async (input) => {
      const i = (input ?? {}) as {
        urls?: unknown;
        category?: unknown;
        search?: unknown;
        limit?: unknown;
        formFactor?: unknown;
      };
      const run = currentSession().fetchRuns.crux;
      if (run.active) {
        return {
          started: false,
          reason:
            'A CrUX run is already in progress — poll get_fetch_progress or cancel_fetch first.',
          state: run.snapshot,
        };
      }
      const { urls, truncated } = resolveActionUrls(i);
      if (urls.length === 0) {
        return {
          started: false,
          reason:
            'No URLs matched — pass an explicit `urls` array or a `category` that has rows in this project.',
          state: run.snapshot,
        };
      }
      const formFactor =
        i.formFactor === 'desktop'
          ? ('desktop' as const)
          : i.formFactor === 'both'
            ? ('both' as const)
            : ('phone' as const);
      void runCruxJob({ urls, formFactor }).catch((err) => {
        logger.log(
          'error',
          'crux',
          `MCP-triggered run failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      });
      return {
        started: run.active,
        total: run.snapshot.total,
        truncated,
        state: run.snapshot,
      };
    },

    'spelling-run': async (input) => {
      const i = (input ?? {}) as {
        urls?: unknown;
        category?: unknown;
        search?: unknown;
        limit?: unknown;
      };
      const run = currentSession().fetchRuns.spelling;
      if (run.active) {
        return {
          started: false,
          reason:
            'A spelling run is already in progress — poll get_fetch_progress or cancel_fetch first.',
          state: run.snapshot,
        };
      }
      const { urls, truncated } = resolveActionUrls(i);
      if (urls.length === 0) {
        return {
          started: false,
          reason:
            'No URLs matched — pass an explicit `urls` array or a `category` that has rows in this project.',
          state: run.snapshot,
        };
      }
      void runSpellingJob({ urls }).catch((err) => {
        logger.log(
          'error',
          'languagetool',
          `MCP-triggered run failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      });
      return {
        started: run.active,
        total: run.snapshot.total,
        truncated,
        state: run.snapshot,
      };
    },

    'ai-run': async (input) => {
      const i = (input ?? {}) as {
        provider?: unknown;
        model?: unknown;
        prompt?: unknown;
        urls?: unknown;
        category?: unknown;
        search?: unknown;
        limit?: unknown;
      };
      const provider = typeof i.provider === 'string' ? i.provider : '';
      if (
        provider !== 'openai' &&
        provider !== 'anthropic' &&
        provider !== 'ollama'
      ) {
        throw new Error(
          'ai_run requires `provider` to be one of: openai, anthropic, ollama.',
        );
      }
      const prompt = typeof i.prompt === 'string' ? i.prompt : '';
      if (prompt.trim() === '') {
        throw new Error(
          'ai_run requires a non-empty `prompt` (supports {url}/{title}/{description}/{h1}/{body} placeholders).',
        );
      }
      const run = currentSession().fetchRuns.ai;
      if (run.active) {
        return {
          started: false,
          reason:
            'An AI run is already in progress — poll get_fetch_progress or cancel_fetch first.',
          state: run.snapshot,
        };
      }
      const { urls, truncated } = resolveActionUrls(i);
      if (urls.length === 0) {
        return {
          started: false,
          reason:
            'No URLs matched — pass an explicit `urls` array or a `category` that has rows in this project.',
          state: run.snapshot,
        };
      }
      const model = typeof i.model === 'string' ? i.model : undefined;
      void runAiJob({ provider, model, prompt, urls }).catch((err) => {
        logger.log(
          'error',
          'ai',
          `MCP-triggered run failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      });
      // runAiJob skips URLs with no crawled page context; if that leaves
      // nothing it returns synchronously without flipping the active flag.
      if (!run.active) {
        return {
          started: false,
          reason:
            'None of the matched URLs are crawled in this project, so there is no page context to build prompts from.',
          state: run.snapshot,
        };
      }
      return {
        started: true,
        total: run.snapshot.total,
        truncated,
        state: run.snapshot,
      };
    },

    'seo-run': async (input) => {
      const i = (input ?? {}) as {
        provider?: unknown;
        urls?: unknown;
        category?: unknown;
        search?: unknown;
        limit?: unknown;
      };
      const provider = typeof i.provider === 'string' ? i.provider : '';
      if (
        provider !== 'ahrefs' &&
        provider !== 'majestic' &&
        provider !== 'moz' &&
        provider !== 'semrush'
      ) {
        throw new Error(
          'seo_run requires `provider` to be one of: ahrefs, majestic, moz, semrush.',
        );
      }
      const run = currentSession().fetchRuns.seo;
      if (run.active) {
        return {
          started: false,
          reason:
            'An SEO run is already in progress — poll get_fetch_progress or cancel_fetch first.',
          state: run.snapshot,
        };
      }
      const { urls, truncated } = resolveActionUrls(i);
      if (urls.length === 0) {
        return {
          started: false,
          reason:
            'No URLs matched — pass an explicit `urls` array or a `category` that has rows in this project.',
          state: run.snapshot,
        };
      }
      void runSeoJob({ provider, urls }).catch((err) => {
        logger.log(
          'error',
          'seo',
          `MCP-triggered run failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      });
      return {
        started: run.active,
        total: run.snapshot.total,
        truncated,
        state: run.snapshot,
      };
    },

    'fetch-progress': async (input) => {
      const kind = (input as { kind?: unknown } | null)?.kind;
      const fr = currentSession().fetchRuns;
      const all = {
        pagespeed: fr.pagespeed.snapshot,
        crux: fr.crux.snapshot,
        spelling: fr.spelling.snapshot,
        ai: fr.ai.snapshot,
        seo: fr.seo.snapshot,
        metrica: fr.metrica.snapshot,
      };
      if (
        kind === 'pagespeed' ||
        kind === 'crux' ||
        kind === 'spelling' ||
        kind === 'ai' ||
        kind === 'seo' ||
        kind === 'metrica'
      ) {
        return { [kind]: all[kind] };
      }
      return all;
    },

    'fetch-cancel': async (input) => {
      const kind = (input as { kind?: unknown } | null)?.kind;
      const fr = currentSession().fetchRuns;
      const cancelled: Record<string, { wasRunning: boolean }> = {};
      const cancelPagespeed = (): void => {
        const was = fr.pagespeed.active;
        if (was) fr.pagespeed.cancelRequested = true;
        cancelled.pagespeed = { wasRunning: was };
      };
      const cancelAi = (): void => {
        const was = fr.ai.active;
        if (was) fr.ai.cancelRequested = true;
        cancelled.ai = { wasRunning: was };
      };
      const cancelSeo = (): void => {
        const was = fr.seo.active;
        if (was) fr.seo.cancelRequested = true;
        cancelled.seo = { wasRunning: was };
      };
      const cancelCrux = (): void => {
        const was = fr.crux.active;
        if (was) fr.crux.cancelRequested = true;
        cancelled.crux = { wasRunning: was };
      };
      const cancelSpelling = (): void => {
        const was = fr.spelling.active;
        if (was) fr.spelling.cancelRequested = true;
        cancelled.spelling = { wasRunning: was };
      };
      const cancelMetrica = (): void => {
        cancelled.metrica = { wasRunning: cancelMetricaFetch() };
      };
      if (kind === 'pagespeed') cancelPagespeed();
      else if (kind === 'crux') cancelCrux();
      else if (kind === 'spelling') cancelSpelling();
      else if (kind === 'ai') cancelAi();
      else if (kind === 'seo') cancelSeo();
      else if (kind === 'metrica') cancelMetrica();
      else {
        cancelPagespeed();
        cancelCrux();
        cancelSpelling();
        cancelAi();
        cancelSeo();
        cancelMetrica();
      }
      return { ok: true, cancelled };
    },

    // ---- Faz 0.5 closeout — bulk export + project-file actions. These
    // were the last `[⏸]` items: dialog-driven in the desktop, exposed
    // here with explicit paths (an agent can't drive a save/open dialog). ----

    'export-bulk': async (input) => {
      const dir = assertMcpExportPath((input as { outputDir?: string }).outputDir, {
        field: 'outputDir',
        folder: true,
      });
      await mkdir(dir, { recursive: true });
      return runBulkExport(getDb(), dir);
    },

    'project-save-as': async (input) => {
      // Writes the same single compressed container the UI writes, so an
      // agent-made snapshot is a normal project file. Unlike the desktop
      // handler this does NOT bind the session to it — an agent taking a
      // snapshot shouldn't yank the UI onto a different document.
      const target = assertMcpProjectPath((input as { filePath?: string }).filePath, 'filePath');
      const sess = currentSession();
      const wasDirty = sess.dirty;
      const boundPath = sess.currentProjectPath;
      const result = await saveProjectDocument(sess, target, { rebind: false });
      // Restore the binding: this was a snapshot, not a Save As.
      sess.currentProjectPath = boundPath;
      sess.dirty = wasDirty;
      updateWindowTitle(sess);
      return { filePath: target, bytesWritten: result.bytesWritten };
    },

    'project-save-encrypted': async (input) => {
      const i = input as { filePath?: string; password?: string };
      const filePath = assertMcpExportPath(i.filePath);
      if (!i.password) throw new Error('password is required.');
      const tmpPath = join(app.getPath('temp'), `freecrawl-enc-${Date.now()}.seoproject`);
      try {
        await snapshotDatabaseWithTitle(currentSession(), tmpPath);
        const { encryptFile } = await import('./project-encryption.js');
        const result = await encryptFile(tmpPath, filePath, i.password);
        return { filePath, bytesWritten: result.bytesWritten };
      } finally {
        try {
          const { unlinkSync } = await import('node:fs');
          unlinkSync(tmpPath);
        } catch {
          /* best-effort tmp cleanup */
        }
      }
    },

    'project-open-encrypted': async (input) => {
      // Decrypt a .seoproject.enc to an explicit destination, then make it
      // the desktop's active project (this DOES switch the UI).
      const i = input as {
        filePath?: string;
        password?: string;
        destPath?: string;
        force?: boolean;
      };
      if (!i.filePath) throw new Error('filePath is required (source .seoproject.enc).');
      if (!i.password) throw new Error('password is required.');
      const destPath = assertMcpProjectPath(i.destPath, 'destPath');
      const sess = currentSession();
      // The window would ask its user about unsaved work, and the agent would
      // wait for an answer nobody may be there to give.
      if (sess.kind !== 'headless' && sess.dirty && i.force !== true) {
        throw new BridgeRequestError({
          error: 'project-locked',
          message:
            'The desktop window has unsaved work, which opening another project drops. To keep ' +
            'it, write a copy with project_save_as first; then call again with force:true.',
        });
      }
      const { decryptFile } = await import('./project-encryption.js');
      await decryptFile(i.filePath, destPath, i.password);
      await openProjectAtPath(destPath, { discardUnsaved: true });
      return { filePath: destPath };
    },
  };

  crawlController = {
    launchCrawl,
    stopCrawl: () => currentSession().activeCrawler?.stop(),
    pauseCrawl: () => currentSession().activeCrawler?.pause(),
    resumeCrawl: () => currentSession().activeCrawler?.resume(),
    clearCrawl: () => clearCrawlDb(),
    actions: mcpActions,
  };

  // Shared between the renderer's IPC `crawl:clear` and the MCP bridge's
  // `POST /v1/crawl/clear` — keeps the two surfaces from drifting (e.g.
  // remembering to drop `currentSession().pendingRecoveryCheckpoint` and fire
  // `dataChanged` in both places). Without this helper an MCP-driven
  // re-start after a completed crawl is a no-op because the crawler's
  // resume-vs-fresh decision keeps existing rows when the start URL
  // matches the previous one.
  async function clearCrawlDb(): Promise<void> {
    const t0 = Date.now();
    // Capture the calling window's session once and drive the whole clear
    // through it. Every per-window resource — crawler, DB, writer pool — must
    // be THIS session's, not the process-wide default. Resolving each piece
    // via the module singletons (as an earlier version did for the writer
    // pool) reset the primary window's DB from a secondary window, so the
    // secondary window's rows survived and its Clear looked like a bare
    // refresh. See ProjectSession / sessionFor for the per-window model.
    const session = currentSession();
    session.activeCrawler?.stop();
    session.activeCrawler = null;
    await disposeBrowserPool(session);
    const database = session.getDb();
    // Route reset() through THIS session's writer pool so it sits behind any
    // in-flight writeFetchedUrl RPCs in the worker's FIFO. Without
    // this, the main process truncates the urls table while the
    // writer worker is still draining the last batch of per-URL
    // writes — those writes win the SQLite lock race and resurrect
    // ~19 rows in the table after Clear. Going through the pool
    // serialises naturally: every queued write completes, then reset
    // runs against an already-stopped crawler.
    if (session.writerPool.isReady()) {
      try {
        await session.writerPool.call('reset', []);
      } catch {
        // Worker terminated or RPC timed out — fall back to direct
        // reset rather than leaving the table half-cleared.
        database.reset();
      }
    } else {
      database.reset();
    }
    // Belt-and-braces: reset() above already includes a DELETE FROM
    // crawl_queue, but if anything (a late-firing checkpoint timer, a
    // half-finished post-crawl pass) writes to that table after the
    // exec() returns, the user would see a stale recovery prompt next
    // launch. An explicit second sweep here is cheap and guarantees
    // the queue is empty when the IPC handler resolves.
    try {
      database.clearQueueCheckpoint();
    } catch {
      /* table missing on very old DBs — recovery just won't fire */
    }
    // The in-memory recovery snapshot is captured at app boot from the
    // queue-on-disk; reset() now wipes that data, but the snapshot
    // mirror still holds the pre-reset entries. Drop it so a stale
    // dialog can't fire after Clear if the user cancelled the boot
    // prompt earlier.
    session.pendingRecoveryCheckpoint = [];
    // Broadcast `dataChanged` to THIS session's window so its table /
    // overview / detail panels re-query against the now-empty DB instead of
    // showing stale rows until the next refresh tick.
    fireDataChanged(session);
    logger.log(
      'info',
      'main',
      `Clear completed in ${Date.now() - t0} ms`,
      undefined,
      session.logTag,
    );
  }

  registerHandle(IPC.crawlClear, () => clearCrawlDb());

  registerHandle(IPC.crawlAddUrl, (_e, url: string): { accepted: boolean } => {
    const addUrlSession = currentSession();
    const addUrlCrawler = addUrlSession.activeCrawler;
    if (!addUrlCrawler) return { accepted: false };
    const accepted = addUrlCrawler.enqueueManual(url);
    if (accepted) {
      logger.log('info', 'crawler', `Manual URL added: ${url}`, undefined, addUrlSession.logTag);
    }
    return { accepted };
  });

  registerHandle(IPC.projectSaveAs, () => runSaveProjectAs());
  registerHandle(IPC.projectSave, () => runSaveProject());

  registerHandle(
    IPC.projectOpen,
    async (
      _e,
      filePath: string | undefined,
    ): Promise<{ filePath: string } | null> => {
      let target = filePath;
      if (!target) {
        const parent = dialogParent();
        if (!parent) return null;
        const res = await dialog.showOpenDialog(parent, {
          title: L().dlgOpenProjectTitle,
          properties: ['openFile'],
          filters: [
            { name: L().filterFreeCrawlProject, extensions: ['seoproject', 'sqlite', 'db'] },
            { name: L().filterAllFiles, extensions: ['*'] },
          ],
        });
        if (res.canceled || res.filePaths.length === 0) return null;
        target = res.filePaths[0]!;
      }
      try {
        if (!(await openProjectAtPath(target))) return null;
        return { filePath: target };
      } catch (err) {
        if (mainWindow) {
          dialog.showErrorBox(
            L().dlgOpenProjectFailedTitle,
            `${L().msgCouldNotOpenPath.replace('{path}', target)}\n\n${(err as Error).message}`,
          );
        }
        return null;
      }
    },
  );

  registerHandle(IPC.projectCurrentPath, (): string | null => {
    return currentSession().currentProjectPath || null;
  });

  // Per-project settings — read/write the active project's saved crawl
  // config. On the default scratch DB (no `currentSession().currentProjectPath`) these are
  // no-ops and the renderer keeps using its global-prefs config.
  registerHandle(
    IPC.projectOpenProgressGet,
    (): ProjectOpenProgress | null => currentSession().openProgress,
  );
  registerHandle(IPC.projectConfigGet, (): CrawlConfig | null => {
    if (!currentSession().currentProjectPath) return null;
    try {
      // Same fallback as the open-project push: prefer `lastCrawlConfig`, else
      // the engine's `startUrl` seed, so a CLI-crawled or legacy project still
      // restores its URL bar on the renderer's cold-start pull.
      return restoreProjectConfig(getDb());
    } catch {
      return null;
    }
  });

  registerHandle(IPC.projectConfigSet, (_e, config: CrawlConfig): void => {
    if (!currentSession().currentProjectPath) return;
    try {
      getDb().setMeta('lastCrawlConfig', serializeConfigWithEncryptedSecrets(config));
      getDb().applyCrawlConfigFlags(config);
      currentSession().lastCrawlConfig = config;
    } catch (err) {
      logger.log(
        'warn',
        'main',
        `projectConfigSet failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  });

  // Recent-projects management (archiving / tagging).
  registerHandle(
    IPC.recentProjectsList,
    (): RecentProject[] => getRecentProjectEntries(),
  );
  registerHandle(
    IPC.recentProjectSetArchived,
    (_e, path: string, archived: boolean): void =>
      setRecentArchived(path, archived === true),
  );
  registerHandle(
    IPC.recentProjectSetTags,
    (_e, path: string, tags: string[]): void =>
      setRecentTags(path, Array.isArray(tags) ? tags : []),
  );
  registerHandle(IPC.recentProjectRemove, (_e, path: string): void =>
    removeRecentProject(path),
  );

  // V1 #4 — Encrypted snapshot export. Flow:
  //   1. WAL checkpoint so the .seoproject file on disk is consistent.
  //   2. VACUUM INTO a tmp .seoproject to capture an atomic snapshot of
  //      the live DB without racing the writer worker.
  //   3. Ask the user for a destination .seoproject.enc path.
  //   4. AES-256-GCM encrypt the snapshot, write to dst, delete the tmp.
  registerHandle(
    IPC.projectSaveEncrypted,
    async (
      _e,
      password: string,
    ): Promise<{ filePath: string; bytesWritten: number } | { error: string } | null> => {
      const win = dialogParent();
      if (!win) return null;
      if (typeof password !== 'string' || password.length === 0) {
        return { error: 'Password is required.' };
      }
      loadPrefs();
      const baseDir = (() => {
        const raw = prefsCache['projectSaveDir'];
        if (typeof raw === 'string' && raw.trim().length > 0) return raw;
        return app.getPath('documents');
      })();
      const res = await dialog.showSaveDialog(win, {
        title: L().dlgSaveEncSnapshotTitle,
        defaultPath: join(baseDir, 'crawl.seoproject.enc'),
        filters: [
          { name: L().filterFreeCrawlEncProject, extensions: ['enc', 'seoproject.enc'] },
          { name: L().filterAllFiles, extensions: ['*'] },
        ],
      });
      if (res.canceled || !res.filePath) return null;
      const target = res.filePath;

      const tmpPath = join(app.getPath('temp'), `freecrawl-enc-${Date.now()}.seoproject`);
      try {
        await snapshotDatabaseWithTitle(currentSession(), tmpPath);
        const { encryptFile } = await import('./project-encryption.js');
        const result = await encryptFile(tmpPath, target, password);

        await dialog.showMessageBox(win, {
          type: 'info',
          title: L().dlgEncSnapshotSavedTitle,
          message: L().msgEncSnapshotWritten.replace(
            '{size}',
            (result.bytesWritten / (1024 * 1024)).toFixed(1),
          ),
          detail: `${target}\n\n${L().detailEncSnapshotKeepPassword}`,
          buttons: [L().btnOk],
          noLink: true,
        });
        return { filePath: target, bytesWritten: result.bytesWritten };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        logger.log('warn', 'main', `projectSaveEncrypted failed: ${message}`);
        return { error: message };
      } finally {
        try {
          const { unlinkSync } = await import('node:fs');
          unlinkSync(tmpPath);
        } catch {
          /* best-effort tmp cleanup */
        }
      }
    },
  );

  registerHandle(
    IPC.projectOpenEncrypted,
    async (
      _e,
      password: string,
    ): Promise<{ filePath: string } | { error: string } | null> => {
      const win = dialogParent();
      if (!win) return null;
      if (typeof password !== 'string' || password.length === 0) {
        return { error: 'Password is required.' };
      }
      const open = await dialog.showOpenDialog(win, {
        title: L().dlgOpenEncProjectTitle,
        properties: ['openFile'],
        filters: [
          { name: L().filterFreeCrawlEncProject, extensions: ['enc', 'seoproject.enc'] },
          { name: L().filterAllFiles, extensions: ['*'] },
        ],
      });
      if (open.canceled || open.filePaths.length === 0) return null;
      const srcPath = open.filePaths[0]!;

      loadPrefs();
      const baseDir = (() => {
        const raw = prefsCache['projectSaveDir'];
        if (typeof raw === 'string' && raw.trim().length > 0) return raw;
        return app.getPath('documents');
      })();
      const save = await dialog.showSaveDialog(win, {
        title: L().dlgSaveDecryptedProjectTitle,
        defaultPath: join(baseDir, 'recovered.seoproject'),
        filters: [
          { name: L().filterFreeCrawlProject, extensions: ['seoproject'] },
          { name: L().filterAllFiles, extensions: ['*'] },
        ],
      });
      if (save.canceled || !save.filePath) return null;
      const dstPath = save.filePath;

      try {
        if (isAppDatabasePath(dstPath)) return { error: L().errAppDatabaseFile };
        const { decryptFile } = await import('./project-encryption.js');
        await decryptFile(srcPath, dstPath, password);
        if (!(await openProjectAtPath(dstPath))) return null;
        return { filePath: dstPath };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        logger.log('warn', 'main', `projectOpenEncrypted failed: ${message}`);
        return { error: message };
      }
    },
  );

  registerHandle(
    IPC.confirmClear,
    async (_e, input?: ConfirmClearInput): Promise<ConfirmClearResult> => {
    // Colour marks and notes are the user's own work and go with the rows.
    // A project that has any is always confirmed, naming how many — an
    // earlier "Don't ask me again" was given for crawl data that a
    // re-crawl brings back, which these are not.
    let annotated = 0;
    try {
      annotated = getDb().countAnnotatedUrls();
    } catch {
      /* a project that cannot be read has nothing to warn about */
    }
    if (input?.skip === true && annotated === 0) return { confirmed: true, skipNext: false };
    const win = dialogParent();
    if (!win) return { confirmed: false, skipNext: false };
    const L = getMenuLabels(getMenuLang());
    const res = await dialog.showMessageBox(win, {
      type: 'warning',
      buttons: [L.btnClear, L.btnCancel],
      defaultId: 1,
      cancelId: 1,
      title: L.clearCrawlData,
      message: L.dlgConfirmClearMsg,
      detail:
        annotated > 0
          ? `${L.dlgConfirmClearDetail}

${L.dlgConfirmClearMarks.replace('{n}', annotated.toLocaleString())}`
          : L.dlgConfirmClearDetail,
      // No "Don't ask me again" here: it would not apply to this case.
      ...(annotated > 0 ? {} : { checkboxLabel: L.dlgDontAskAgain, checkboxChecked: false }),
      noLink: true,
    });
    return {
      confirmed: res.response === 0,
      skipNext: res.response === 0 && annotated === 0 && res.checkboxChecked,
    };
    },
  );

  // Row colour marks and notes. Both IPC handlers and the context menu
  // below write through these, so the input is checked in one place.
  //
  // They announce themselves with `urlAnnotationsChanged`, not
  // `dataChanged`: that one makes every view drop what it shows and query
  // again, which for a change to one field of rows already on screen
  // would blank the table on every click. The project is still dirty.
  const setUrlMark = (sess: ProjectSession, ids: number[], color: UrlMarkColor | null): void => {
    if (sess.getDb().setUrlMark(ids, color) === 0) return;
    markDirty(sess);
    sess.send(IPC.urlAnnotationsChanged, {
      urlIds: ids,
      markColor: color,
    } satisfies UrlAnnotationsChangedEvent);
  };
  const setUrlNote = (sess: ProjectSession, ids: number[], note: string | null): void => {
    const stored = normalizeUrlNote(note);
    if (sess.getDb().setUrlNote(ids, stored) === 0) return;
    markDirty(sess);
    sess.send(IPC.urlAnnotationsChanged, {
      urlIds: ids,
      note: stored,
    } satisfies UrlAnnotationsChangedEvent);
  };
  const cleanIds = (ids: unknown): number[] =>
    Array.isArray(ids) ? ids.filter((id): id is number => Number.isInteger(id)) : [];

  registerHandle(IPC.urlMarkSet, (_e, input: UrlMarkSetInput): void => {
    const color = input.color === null ? null : isUrlMarkColor(input.color) ? input.color : undefined;
    if (color === undefined) return;
    setUrlMark(currentSession(), cleanIds(input.urlIds), color);
  });

  registerHandle(IPC.urlNoteSet, (_e, input: UrlNoteSetInput): void => {
    setUrlNote(
      currentSession(),
      cleanIds(input.urlIds),
      typeof input.note === 'string' ? input.note : null,
    );
  });

  registerHandle(IPC.urlsQuery, async (_e, input: UrlsQueryInput): Promise<UrlsQueryResult> => {
    const args: Parameters<typeof ProjectDb.prototype.queryUrls> = [
      {
        limit: input.limit,
        offset: input.offset,
        category: input.category ?? 'all',
        search: input.search,
        sortBy: input.sortBy as string | undefined,
        sortDir: input.sortDir,
        filter: input.filter,
      },
    ];
    // Reader worker first (off-thread); on any failure (worker
    // crashed, swap in flight, timeout) fall back to the main-thread
    // ProjectDb so the UI never blocks on infrastructure trouble.
    return callReaderOrFallback<UrlsQueryResult>('queryUrls', args, () =>
      getDb().queryUrls(args[0]),
    );
  });

  registerHandle(IPC.overviewGet, (): Promise<OverviewCounts> =>
    overviewCountsFor(currentSession()),
  );

  registerHandle(
    IPC.imagesQuery,
    async (_e, input: ImagesQueryInput): Promise<ImagesQueryResult> => {
      const args: Parameters<typeof ProjectDb.prototype.queryImages> = [
        {
          limit: input.limit,
          offset: input.offset,
          search: input.search,
          missingAltOnly: input.missingAltOnly,
          emptyAltOnly: input.emptyAltOnly,
          missingTitleOnly: input.missingTitleOnly,
          duplicateAltOnly: input.duplicateAltOnly,
          internalOnly: input.internalOnly,
          minByteSize: input.minByteSize,
          sortBy: input.sortBy,
          sortDir: input.sortDir,
        },
      ];
      return callReaderOrFallback<ImagesQueryResult>('queryImages', args, () =>
        getDb().queryImages(args[0]),
      );
    },
  );

  registerHandle(
    IPC.brokenLinksQuery,
    async (_e, input: BrokenLinksQueryInput): Promise<BrokenLinksQueryResult> => {
      const args: Parameters<typeof ProjectDb.prototype.queryBrokenLinks> = [
        {
          limit: input.limit,
          offset: input.offset,
          internal: input.internal,
          search: input.search,
        },
      ];
      return callReaderOrFallback<BrokenLinksQueryResult>(
        'queryBrokenLinks',
        args,
        () => getDb().queryBrokenLinks(args[0]),
      );
    },
  );

  registerHandle(IPC.urlContextMenu, (e, input: UrlContextMenuInput) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    // Capture the calling session NOW (ALS is live here). menu.popup() is
    // non-blocking, so the click callbacks below run after this handler has
    // unwound and AsyncLocalStorage is gone — resolving currentSession()/
    // getDb() there would silently hit defaultSession (the primary window)
    // and mutate the WRONG project's DB. Bind everything to `sess`.
    const sess = currentSession();
    const L = getMenuLabels(getMenuLang());

    const template: MenuItemConstructorOptions[] = [
      {
        label: L.ctxCopy,
        click: () => clipboard.writeText(input.url),
      },
      {
        label: L.ctxOpenInBrowser,
        click: () => {
          if (isSafeExternalUrl(input.url)) void shell.openExternal(input.url);
        },
      },
      { type: 'separator' },
      {
        label: L.ctxRespider,
        // No longer gated on a live crawl — `launchRespider` starts a
        // one-URL crawler when none is running, which is when the user
        // actually reaches for this.
        click: () => {
          void launchRespider(sess, [input.url]);
        },
      },
      {
        label: L.ctxRemove,
        click: () => {
          sess.getDb().deleteUrl(input.urlId);
          fireDataChanged(sess);
        },
      },
      { type: 'separator' },
      {
        label: L.ctxOpenRobotsTxt,
        click: () => {
          try {
            const origin = new URL(input.url).origin;
            void shell.openExternal(origin + '/robots.txt');
          } catch {
            /* ignore malformed URL */
          }
        },
      },
    ];

    const menu = Menu.buildFromTemplate(template);
    if (win) menu.popup({ window: win });
    else menu.popup();
  });

  registerHandle(
    IPC.urlBulkContextMenu,
    async (e, input: UrlBulkContextMenuInput) => {
      const win = BrowserWindow.fromWebContents(e.sender);
      // Bind to the calling session (ALS is live here). The click callbacks
      // fire after menu.popup() returns and the handler unwinds, so
      // currentSession()/fireDataChanged() would otherwise hit the primary
      // window's session — see the single-URL menu above.
      const sess = currentSession();
      const db = sess.getDb();
      const ids = input.urlIds;
      if (ids.length === 0) return;
      const urls = db.getUrlsByIds(ids);
      const n = ids.length.toLocaleString();
      const L = getMenuLabels(getMenuLang());

      const template: MenuItemConstructorOptions[] = [
        {
          label: L.ctxCopyNUrls.replace('{n}', n),
          click: () => clipboard.writeText(urls.join('\n')),
        },
        {
          label: L.ctxOpenNUrlsInBrowser.replace('{n}', n),
          // Guard: opening hundreds of tabs at once is a bad default.
          enabled: urls.length <= 20,
          toolTip: urls.length > 20 ? L.ctxOpenLimitTooltip : undefined,
          click: () => {
            for (const u of urls) if (isSafeExternalUrl(u)) void shell.openExternal(u);
          },
        },
        { type: 'separator' },
        {
          label: L.ctxRespiderNUrls.replace('{n}', n),
          // Always available — see the single-URL menu above.
          click: () => {
            void launchRespider(sess, urls);
          },
        },
        {
          label: L.ctxRemoveNUrls.replace('{n}', n),
          click: () => {
            db.deleteUrls(ids);
            fireDataChanged(sess);
          },
        },
        { type: 'separator' },
        {
          label: L.ctxExportNUrlsAsCsv.replace('{n}', n),
          click: async () => {
            const w = win ?? mainWindow;
            if (!w) return;
            const res = await dialog.showSaveDialog(w, {
              defaultPath: exportFileName('selected', 'csv'),
              filters: [{ name: 'CSV', extensions: ['csv'] }],
            });
            if (res.canceled || !res.filePath) return;
            await exportUrlsToCsv(db, res.filePath, { selectedIds: ids });
          },
        },
      ];

      const menu = Menu.buildFromTemplate(template);
      if (win) menu.popup({ window: win });
      else menu.popup();
    },
  );

  /**
   * Selection-aware context menu for the URL grid.
   *
   * Supersedes the two menus above for right-clicks inside the table:
   * those two are row-only, which forced the renderer to collapse a cell
   * or column selection down to a single row before it could show a
   * menu. Here the renderer keeps its selection and tells us which layer
   * the click landed in; the menu names that scope and the row-semantic
   * actions apply to every row the selection touches.
   *
   * The Copy item is pushed back to the renderer over `urlGridCopy`
   * instead of being executed here — only the renderer knows what a cell
   * says. Everything else is handled in place.
   */
  registerHandle(
    IPC.urlGridContextMenu,
    (e, input: UrlGridContextMenuInput): void => {
      const win = BrowserWindow.fromWebContents(e.sender);
      // Bind to the calling session while ALS is still live — popup() is
      // non-blocking, so the click callbacks run after this handler has
      // unwound (same reasoning as the two menus above).
      const sess = currentSession();
      const db = sess.getDb();
      const ids = input.urlIds;
      if (ids.length === 0) return;
      // Display order, not id order — `ids` arrives in the order the rows
      // appear on screen and every item below should honour that.
      const urls = db.getUrlsByIdsInOrder(ids);
      const many = ids.length > 1;
      const n = ids.length.toLocaleString();
      const L = getMenuLabels(getMenuLang());

      // Name what the user actually picked, so the menu reads as a
      // continuation of the selection rather than a reset of it.
      const copyLabel = ((): string => {
        if (input.scope === 'columns') {
          return input.columnCount > 1
            ? L.ctxCopyNColumns.replace('{n}', input.columnCount.toLocaleString())
            : L.ctxCopyColumn;
        }
        if (input.scope === 'cells') {
          return input.cellCount > 1
            ? L.ctxCopyNCells.replace('{n}', input.cellCount.toLocaleString())
            : L.ctxCopyCell;
        }
        return many ? L.ctxCopyNRows.replace('{n}', n) : L.ctxCopyRow;
      })();

      // What the selection already carries decides which of the mark and
      // note items can do anything.
      const annotations = db.getUrlAnnotations(ids);
      const anyMarked = annotations.some((a) => a.markColor !== null);
      const anyNoted = annotations.some((a) => a.note !== null);
      const clickedNote = annotations.find((a) => a.id === input.urlId)?.note ?? '';

      const template: MenuItemConstructorOptions[] = [
        {
          label: copyLabel,
          click: () => {
            if (!e.sender.isDestroyed()) {
              e.sender.send(IPC.urlGridCopy, 'copy-selection' satisfies UrlGridCopyEvent);
            }
          },
        },
        {
          label: many ? L.ctxCopyNUrls.replace('{n}', n) : L.ctxCopy,
          click: () => clipboard.writeText(urls.join('\n')),
        },
        {
          label: many ? L.ctxOpenNUrlsInBrowser.replace('{n}', n) : L.ctxOpenInBrowser,
          // Opening hundreds of tabs at once is a bad default.
          enabled: urls.length <= 20,
          toolTip: urls.length > 20 ? L.ctxOpenLimitTooltip : undefined,
          click: () => {
            for (const u of urls) if (isSafeExternalUrl(u)) void shell.openExternal(u);
          },
        },
        { type: 'separator' },
        {
          label: many ? L.ctxRespiderNUrls.replace('{n}', n) : L.ctxRespider,
          click: () => {
            void launchRespider(sess, urls);
          },
        },
        {
          label: many ? L.ctxRemoveNUrls.replace('{n}', n) : L.ctxRemove,
          click: () => {
            db.deleteUrls(ids);
            fireDataChanged(sess);
          },
        },
        { type: 'separator' },
        // Colour marks and notes — the user's own progress tracking. They
        // live on the row, so a Re-Spider or a refresh crawl keeps them.
        {
          label: many ? L.ctxMarkNRows.replace('{n}', n) : L.ctxMark,
          submenu: [
            ...URL_MARK_COLORS.map(
              (color): MenuItemConstructorOptions => ({
                label: L[MARK_COLOR_LABEL[color]],
                icon: markSwatch(color),
                click: () => setUrlMark(sess, ids, color),
              }),
            ),
            { type: 'separator' },
            {
              label: L.ctxMarkRemove,
              enabled: anyMarked,
              click: () => setUrlMark(sess, ids, null),
            },
          ],
        },
        {
          label: many
            ? L.ctxNoteAddNRows.replace('{n}', n)
            : clickedNote
              ? L.ctxNoteEdit
              : L.ctxNoteAdd,
          click: () => {
            if (e.sender.isDestroyed()) return;
            e.sender.send(IPC.urlNoteEdit, {
              urlIds: ids,
              url: input.url,
              note: clickedNote,
            } satisfies UrlNoteEditEvent);
          },
        },
        {
          label: many ? L.ctxNoteDeleteNRows.replace('{n}', n) : L.ctxNoteDelete,
          enabled: anyNoted,
          click: () => setUrlNote(sess, ids, null),
        },
        { type: 'separator' },
      ];
      // The tail differs by count, and not only for grammar: bulk export
      // is meaningless for one row, and robots.txt is per-origin so it
      // only makes sense when there's a single URL in play. Same split
      // the two older menus used.
      if (many) {
        template.push({
          label: L.ctxExportNUrlsAsCsv.replace('{n}', n),
          click: async () => {
            const w = win ?? mainWindow;
            if (!w) return;
            const res = await dialog.showSaveDialog(w, {
              defaultPath: exportFileName('selected', 'csv'),
              filters: [{ name: 'CSV', extensions: ['csv'] }],
            });
            if (res.canceled || !res.filePath) return;
            await exportUrlsToCsv(db, res.filePath, { selectedIds: ids });
          },
        });
      } else {
        template.push({
          label: L.ctxOpenRobotsTxt,
          click: () => {
            try {
              void shell.openExternal(new URL(input.url).origin + '/robots.txt');
            } catch {
              /* ignore malformed URL */
            }
          },
        });
      }

      const menu = Menu.buildFromTemplate(template);
      if (win) menu.popup({ window: win });
      else menu.popup();
    },
  );

  registerHandle(IPC.urlDetailGet, async (_e, input: UrlDetailInput): Promise<UrlDetail | null> =>
    callReaderOrFallback<UrlDetail | null>(
      'getUrlDetail',
      [input.id, input.linkLimit ?? 500],
      () => getDb().getUrlDetail(input.id, input.linkLimit ?? 500),
    ),
  );

  registerHandle(
    IPC.urlSourceGet,
    (_e, input: UrlSourceInput): UrlSourceResult => {
      const r = getDb().getUrlSource(input.id);
      if (!r) {
        return {
          body: null,
          bodyLength: 0,
          truncated: false,
          capturedAt: null,
          renderedBody: null,
          renderedBodyLength: null,
          renderMs: null,
          screenshotFullpagePath: null,
          screenshotFoldPath: null,
          screenshotMobilePath: null,
        };
      }
      return {
        body: r.body,
        bodyLength: r.bodyLength,
        truncated: r.truncated,
        capturedAt: r.capturedAt,
        renderedBody: r.renderedBody,
        renderedBodyLength: r.renderedBodyLength,
        renderMs: r.renderMs,
        screenshotFullpagePath: r.screenshotFullpagePath,
        screenshotFoldPath: r.screenshotFoldPath,
        screenshotMobilePath: r.screenshotMobilePath,
      };
    },
  );

  registerHandle(
    IPC.urlPageImages,
    (_e, input: UrlPageImagesInput): UrlPageImagesResult => {
      const rows = getDb().pageImagesDetailed(input.id, input.limit ?? 5000);
      return { rows };
    },
  );

  registerHandle(IPC.urlClusterMembers, (_e, urlId: number) =>
    getDb().urlClusterMembers(urlId),
  );

  registerHandle(
    IPC.duplicateClustersList,
    (_e, input: { offset: number; limit: number }) =>
      getDb().listDuplicateClusters(input.offset, input.limit),
  );

  registerHandle(IPC.duplicateClustersCount, () =>
    getDb().countDuplicateClusterMembers(),
  );

  registerHandle(
    IPC.urlCertInfo,
    (_e, input: UrlCertInfoInput): UrlCertInfoResult => {
      const r = getDb().getHostCertForUrl(input.id);
      if (!r) {
        return {
          host: null,
          validFrom: null,
          validTo: null,
          daysUntilExpiry: null,
          issuer: null,
          subject: null,
          signatureAlgorithm: null,
          protocol: null,
          chainLength: null,
          chainSubjects: null,
          probeStatus: -1,
          probeError: null,
          probedAt: null,
        };
      }
      return r;
    },
  );

  registerHandle(IPC.summaryGet, (): Promise<CrawlSummary> =>
    callReaderOrFallback<CrawlSummary>('getSummary', [], () => getDb().getSummary()),
  );

  registerHandle(
    IPC.exportCsv,
    async (_e, input: ExportCsvInput): Promise<ExportCsvResult> => {
      let filePath = input.filePath;
      const isSelection = (input.selectedIds?.length ?? 0) > 0;
      if (!filePath) {
        const res = await dialog.showSaveDialog(mainWindow!, {
          defaultPath: exportFileName(isSelection ? 'selected' : 'export', 'csv'),
          filters: [{ name: 'CSV', extensions: ['csv'] }],
        });
        if (res.canceled || !res.filePath) {
          return { filePath: '', rowsWritten: 0 };
        }
        filePath = res.filePath;
      }
      const { rowsWritten } = await exportUrlsToCsv(getDb(), filePath, {
        selectedIds: input.selectedIds,
        category: input.category,
      });
      return { filePath, rowsWritten };
    },
  );

  registerHandle(
    IPC.exportJson,
    async (_e, input: ExportJsonInput): Promise<ExportJsonResult> => {
      let filePath = input.filePath;
      const isSelection = (input.selectedIds?.length ?? 0) > 0;
      if (!filePath) {
        const res = await dialog.showSaveDialog(mainWindow!, {
          defaultPath: exportFileName(isSelection ? 'selected' : 'export', 'json'),
          filters: [{ name: 'JSON', extensions: ['json'] }],
        });
        if (res.canceled || !res.filePath) {
          return { filePath: '', rowsWritten: 0 };
        }
        filePath = res.filePath;
      }
      const { rowsWritten } = await exportUrlsToJson(getDb(), filePath, {
        selectedIds: input.selectedIds,
        pretty: input.pretty,
        category: input.category,
      });
      return { filePath, rowsWritten };
    },
  );

  registerHandle(
    IPC.exportXml,
    async (_e, input: ExportXmlInput): Promise<ExportXmlResult> => {
      let filePath = input.filePath;
      const isSelection = (input.selectedIds?.length ?? 0) > 0;
      if (!filePath) {
        const res = await dialog.showSaveDialog(mainWindow!, {
          defaultPath: exportFileName(isSelection ? 'selected' : 'export', 'xml'),
          filters: [{ name: 'XML', extensions: ['xml'] }],
        });
        if (res.canceled || !res.filePath) {
          return { filePath: '', rowsWritten: 0 };
        }
        filePath = res.filePath;
      }
      const { rowsWritten } = await exportUrlsToXml(getDb(), filePath, {
        selectedIds: input.selectedIds,
        category: input.category,
      });
      return { filePath, rowsWritten };
    },
  );

  registerHandle(
    IPC.exportBrokenLinks,
    async (
      _e,
      input: ExportBrokenLinksInput,
    ): Promise<ExportBrokenLinksResult> => {
      let filePath = input.filePath;
      if (!filePath) {
        const res = await dialog.showSaveDialog(mainWindow!, {
          defaultPath: exportFileName('broken-links', 'csv'),
          filters: [{ name: 'CSV', extensions: ['csv'] }],
        });
        if (res.canceled || !res.filePath) {
          return { filePath: '', rowsWritten: 0 };
        }
        filePath = res.filePath;
      }
      const { rowsWritten } = await exportBrokenLinksToCsv(getDb(), filePath, {
        internal: input.internal,
        search: input.search,
      });
      return { filePath, rowsWritten };
    },
  );

  registerHandle(
    IPC.exportImages,
    async (
      _e,
      input: ExportImagesInput,
    ): Promise<ExportImagesResult> => {
      let filePath = input.filePath;
      if (!filePath) {
        const res = await dialog.showSaveDialog(mainWindow!, {
          defaultPath: exportFileName('images', 'csv'),
          filters: [{ name: 'CSV', extensions: ['csv'] }],
        });
        if (res.canceled || !res.filePath) {
          return { filePath: '', rowsWritten: 0 };
        }
        filePath = res.filePath;
      }
      const { rowsWritten } = await exportImagesToCsv(getDb(), filePath, {
        missingAltOnly: input.missingAltOnly,
        emptyAltOnly: input.emptyAltOnly,
        missingTitleOnly: input.missingTitleOnly,
        duplicateAltOnly: input.duplicateAltOnly,
        search: input.search,
        minByteSize: input.minByteSize,
      });
      return { filePath, rowsWritten };
    },
  );

  registerHandle(
    IPC.exportGrid,
    async (_e, input: ExportGridInput): Promise<ExportGridResult> => {
      const win = dialogParent();
      if (!win) return { filePath: null, rowsWritten: 0 };
      loadPrefs();
      const baseDir = (() => {
        const raw = prefsCache['exportDir'] ?? prefsCache['projectSaveDir'];
        if (typeof raw === 'string' && raw.trim().length > 0) return raw;
        return app.getPath('documents');
      })();
      // The chosen filter decides the format, so the user picks CSV vs
      // Excel the same way they do in every other save dialog — no extra
      // format toggle in the panel UI.
      const res = await dialog.showSaveDialog(win, {
        title: L().dlgExportTableTitle,
        defaultPath: join(baseDir, exportFileName(input.fileName, 'xlsx')),
        filters: [
          { name: L().filterExcelWorkbook, extensions: ['xlsx'] },
          { name: 'CSV', extensions: ['csv'] },
        ],
      });
      if (res.canceled || !res.filePath) return { filePath: null, rowsWritten: 0 };
      const target = res.filePath;
      const format = target.toLowerCase().endsWith('.csv') ? 'csv' : 'xlsx';
      const result = await exportGrid(target, {
        format,
        headers: input.headers,
        rows: input.rows,
        sheetName: input.sheetName ?? input.fileName,
      });
      logger.log(
        'info',
        'main',
        `Exported ${result.rowsWritten} row(s) to ${target}`,
      );
      return { filePath: result.filePath, rowsWritten: result.rowsWritten };
    },
  );

  registerHandle(
    IPC.exportTabular,
    async (_e, input: ExportTabularInput): Promise<ExportTabularResult> => {
      const { format, sections, columns, selectedIds, csvBom } = input;
      const { search, filter } = input;
      let outputPath = input.filePath ?? '';
      const isSelection = (selectedIds?.length ?? 0) > 0;
      const multiSection = sections.length > 1;
      // Hierarchical export (any section with a subdir) always lands in
      // a folder root so the tree can be reconstructed under it.
      const hasSubdirs = sections.some((s) => !!s.subdir);
      const needsFolder = format !== 'xlsx' && (multiSection || hasSubdirs);
      if (!outputPath) {
        if (needsFolder) {
          const res = await dialog.showOpenDialog(mainWindow!, {
            properties: ['openDirectory', 'createDirectory'],
            title: L().dlgChooseExportFolderTitle.replace(
              '{format}',
              format.toUpperCase(),
            ),
          });
          if (res.canceled || res.filePaths.length === 0) {
            return { filePath: '', files: [], rowsWritten: 0 };
          }
          outputPath = res.filePaths[0]!;
        } else {
          const ext = format;
          const filterName =
            format === 'xlsx'
              ? L().filterExcelWorkbook
              : format === 'csv'
                ? 'CSV (UTF-8)'
                : format === 'json'
                  ? 'JSON'
                  : 'XML';
          const res = await dialog.showSaveDialog(mainWindow!, {
            defaultPath: exportFileName(isSelection ? 'selected' : 'export', ext),
            filters: [{ name: filterName, extensions: [ext] }],
          });
          if (res.canceled || !res.filePath) {
            return { filePath: '', files: [], rowsWritten: 0 };
          }
          outputPath = res.filePath;
        }
      }
      const result = await exportTabular(getDb(), outputPath, {
        format,
        sections,
        columns,
        selectedIds,
        search,
        filter,
        csvBom,
        datasetContext: datasetExportContext(),
      });
      return result;
    },
  );

  registerHandle(
    IPC.dataDeleteByDomain,
    async (
      _e,
      input: DataDeleteByDomainInput,
    ): Promise<DataDeleteByDomainResult> => {
      const { urlsDeleted, linksDeleted } = getDb().deleteByDomain(input.domain);
      // Force-invalidate UI caches: row counts, sidebar issues, etc.
      fireDataChanged();
      return { urlsDeleted, linksDeleted };
    },
  );

  // Wave 6 — Crash recovery handlers. The renderer asks `…Status` on
  // mount; if `pendingCount > 0` it shows a confirmation dialog and
  // routes the user's choice to `…Resume` or `…Discard`.
  registerHandle(
    IPC.crashRecoveryStatus,
    async (): Promise<CrashRecoveryStatus> => {
      // Read from the in-memory snapshot we captured before
      // `db.reset()` wiped the previous session's data.
      const sess = currentSession();
      if (sess.pendingRecoveryCheckpoint.length === 0) {
        return { pendingCount: 0, seedUrl: '', mode: 'spider' };
      }
      const mode = sess.lastCrawlConfig?.mode ?? 'spider';
      // Show what the crawl was actually pointed at. A List/Sitemap run
      // checkpoints the first URL of its list rather than its own seed
      // (see the resume handler), so quoting it back would name a random
      // content page as the "start URL" of a sitemap crawl.
      const seedUrl =
        mode === 'spider'
          ? (sess.pendingRecoveryCheckpoint[0]?.seedUrl ?? '')
          : (sess.lastCrawlConfig?.startUrl ?? '');
      return {
        pendingCount: sess.pendingRecoveryCheckpoint.length,
        seedUrl,
        mode,
      };
    },
  );

  registerHandle(
    IPC.crashRecoveryResume,
    async (): Promise<CrashRecoveryResumeResult> => {
      const sess = currentSession();
      if (sess.activeCrawler) return { accepted: false, config: null };
      if (sess.pendingRecoveryCheckpoint.length === 0)
        return { accepted: false, config: null };
      const seedUrl = sess.pendingRecoveryCheckpoint[0]?.seedUrl ?? '';
      const savedCfg = sess.lastCrawlConfig;
      if (!savedCfg) return { accepted: false, config: null };
      // Spider mode checkpoints the *resolved* start URL (post-redirect),
      // which is also what `project_meta.startUrl` holds — taking it from
      // the checkpoint is what stops the resume from reading as a different
      // site and wiping the project. List/Sitemap runs rewrite
      // `config.startUrl` to the first URL of their list before the first
      // checkpoint tick, so their seed is a content page, not a start URL:
      // resuming with it would hand a plain HTML page to the sitemap parser
      // and fail. Their saved config already carries the right value.
      const cfg =
        savedCfg.mode === 'spider' && seedUrl
          ? { ...savedCfg, startUrl: seedUrl }
          : savedCfg;
      // List mode seeds from `urlList`, so only the other two need a URL.
      if (cfg.mode !== 'list' && !cfg.startUrl.trim()) {
        return { accepted: false, config: null };
      }
      const crawler = new Crawler(cfg, sess.getDb(), {
        setOp: (op: string) => freezeWatchdog.setMainOp(op),
        parseHtml: parseHtmlViaPool,
        writeFetchedUrl: (payload) => writeFetchedUrlViaPool(sess, payload),
        recomputeIssues: (defs) => recomputeIssuesViaPool(sess, defs),
        runDbPass: (method) => runDbPassViaPool(sess, method),
        dbCall: (method, args) => dbCallViaPool(sess, method, args),
        readWebhookCounts: () => webhookCountsFor(sess),
        // Continue the interrupted crawl only. Without this the same
        // start URL would read as "Start pressed again" and re-fetch the
        // pages that already completed before the crash.
        resumeOnly: true,
      });
      sess.activeCrawler = crawler;
      attachCrawlerListeners(crawler, sess);
      const items = sess.pendingRecoveryCheckpoint.map((c) => ({
        url: c.url,
        depth: c.depth,
      }));
      // Snapshot consumed — clear so a second click can't double-fire.
      sess.pendingRecoveryCheckpoint = [];
      crawler.enqueueCheckpointed(items);
      // Same safety net as launchCrawl — never let a start() throw
      // escape as an unhandledRejection.
      crawler.start().catch((err) => {
        const msg = err instanceof Error ? err.message : String(err);
        crawler.emit('error', `Crawl aborted by unexpected error: ${msg}`);
        releaseCrawlPowerBlocker(crawler);
      });
      // Hand the config back so the toolbar can adopt the crawl that is
      // now actually running. Without this the renderer keeps the blank
      // Spider defaults it booted with, and a Sitemap/List resume reads
      // as "it didn't continue where it left off".
      return { accepted: true, config: cfg };
    },
  );

  registerHandle(IPC.crashRecoveryDiscard, async (): Promise<void> => {
    currentSession().pendingRecoveryCheckpoint = [];
    // Wipe the on-disk crawl_queue too — without this, anything that
    // re-populates the queue between now and the next app launch would
    // resurrect the recovery prompt the user just dismissed.
    try {
      getDb().clearQueueCheckpoint();
    } catch (err) {
      logger.log(
        'warn',
        'main',
        `clearQueueCheckpoint failed on discard: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  });

  // View Source → Markdown. The conversion runs on a parser worker: a
  // multi-MB page parsed on the main thread would stall every IPC.
  registerHandle(
    IPC.urlMarkdownGet,
    async (_e, input: { id: number; rendered?: boolean }): Promise<{ markdown: string | null }> => {
      const db = getDb();
      const src = db.getUrlSource(input.id);
      const html = input.rendered ? (src?.renderedBody ?? null) : (src?.body ?? null);
      if (!html) return { markdown: null };
      const url = db.getUrlById(input.id)?.url ?? '';
      return { markdown: await pageMarkdown(html, url) };
    },
  );

  // Bulk Export → All Page Markdown.
  registerHandle(
    IPC.exportMarkdown,
    async (): Promise<{ outputDir: string; files: number; skipped: number } | null> => {
      const win = dialogParent();
      if (!win) return null;
      const res = await dialog.showOpenDialog(win, {
        title: L().dlgExportMarkdownTitle,
        properties: ['openDirectory', 'createDirectory'],
      });
      if (res.canceled || !res.filePaths[0]) return null;
      const outputDir = join(res.filePaths[0], exportFileName('markdown', 'md').replace(/\.md$/, ''));
      const result = await exportAllPageMarkdown(getDb(), outputDir);
      void dialog
        .showMessageBox(win, {
          type: 'info',
          title: L().dlgExportMarkdownDoneTitle,
          message: L().msgExportMarkdownWritten.replace('{files}', String(result.files)),
          detail: outputDir,
          buttons: [L().btnOk, L().btnOpenFolder],
          defaultId: 0,
          noLink: true,
        })
        .then((r) => {
          if (r.response === 1) void shell.openPath(outputDir);
        });
      return { outputDir, ...result };
    },
  );

  registerHandle(IPC.exportBulk, async (): Promise<BulkExportResult> => {
    if (!mainWindow) {
      return { outputDir: '', files: [], errors: [] };
    }
    const dirRes = await dialog.showOpenDialog(mainWindow, {
      title: L().dlgBulkExportFolderTitle,
      properties: ['openDirectory', 'createDirectory'],
    });
    if (dirRes.canceled || dirRes.filePaths.length === 0) {
      return { outputDir: '', files: [], errors: [] };
    }
    const outputDir = dirRes.filePaths[0]!;
    // Task list + per-category writing live in @freecrawl/core's runBulkExport
    // so the desktop handler and the MCP `export_bulk` action stay in sync.
    const { files, errors } = await runBulkExport(getDb(), outputDir);
    if (mainWindow) {
      const totalRows = files.reduce((s, f) => s + f.rowsWritten, 0);
      await dialog.showMessageBox(mainWindow, {
        type: 'info',
        title: L().dlgBulkExportCompleteTitle,
        message: L()
          .msgBulkExportWritten.replace('{files}', String(files.length))
          .replace('{rows}', totalRows.toLocaleString()),
        detail:
          outputDir +
          (errors.length > 0
            ? `\n\n${L().detailBulkExportErrors}\n${errors
                .map((e) => `• ${e.label}: ${e.error}`)
                .join('\n')}`
            : ''),
        buttons: [L().btnOk, L().btnOpenFolder],
        defaultId: 0,
        noLink: true,
      }).then((res) => {
        if (res.response === 1) void shell.openPath(outputDir);
      });
    }
    return { outputDir, files, errors };
  });

  registerHandle(IPC.pickImageFile, async (): Promise<string | null> => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: L().dlgPickLogoTitle,
      properties: ['openFile'],
      filters: [{ name: L().filterImages, extensions: ['png', 'jpg', 'jpeg', 'svg', 'webp', 'gif'] }],
    });
    const file = res.filePaths[0];
    if (res.canceled || !file) return null;
    const buf = await readFile(file);
    if (buf.byteLength > 1024 * 1024) {
      await dialog.showMessageBox(mainWindow, {
        type: 'warning',
        title: L().dlgPickLogoTitle,
        message: L().msgLogoTooLarge,
        buttons: [L().btnOk],
      });
      return null;
    }
    const ext = file.toLowerCase().split('.').pop() ?? '';
    const mime =
      ext === 'svg'
        ? 'image/svg+xml'
        : ext === 'jpg' || ext === 'jpeg'
          ? 'image/jpeg'
          : ext === 'webp'
            ? 'image/webp'
            : ext === 'gif'
              ? 'image/gif'
              : 'image/png';
    return `data:${mime};base64,${buf.toString('base64')}`;
  });

  registerHandle(
    IPC.exportPdfReport,
    async (_e, input: ExportPdfReportInput): Promise<ExportPdfReportResult> => {
      let filePath = input.filePath;
      if (!filePath) {
        const res = await dialog.showSaveDialog(mainWindow!, {
          defaultPath: exportFileName('report', 'pdf'),
          filters: [{ name: L().filterPdfReport, extensions: ['pdf'] }],
        });
        if (res.canceled || !res.filePath) return { filePath: '', bytesWritten: 0 };
        filePath = res.filePath;
      }
      const bytesWritten = await writePdfReport(
        getDb(),
        filePath,
        await htmlReportDataFor(currentSession(), PDF_MAX_URLS_PER_ISSUE),
      );
      if (mainWindow) {
        await dialog.showMessageBox(mainWindow, {
          type: 'info',
          title: L().dlgPdfReportSavedTitle,
          message: L().msgPdfReportWritten.replace('{size}', String(Math.round(bytesWritten / 1024))),
          detail: filePath,
          buttons: [L().btnOk],
        });
      }
      return { filePath, bytesWritten };
    },
  );

  registerHandle(IPC.exportSeoAudit, async (): Promise<ExportSeoAuditResult> => {
    if (!mainWindow) return { outputDir: '', files: [], errors: [] };
    const dirRes = await dialog.showOpenDialog(mainWindow, {
      title: L().dlgSeoAuditFolderTitle,
      properties: ['openDirectory', 'createDirectory'],
    });
    if (dirRes.canceled || dirRes.filePaths.length === 0) {
      return { outputDir: '', files: [], errors: [] };
    }
    const outputDir = dirRes.filePaths[0]!;
    const result = await runSeoAuditExport(getDb(), outputDir);
    const totalRows = result.files.reduce((sum, f) => sum + f.rowsWritten, 0);
    await dialog.showMessageBox(mainWindow, {
      type: 'info',
      title: L().dlgSeoAuditCompleteTitle,
      message: L()
        .msgSeoAuditWritten.replace('{files}', String(result.files.length))
        .replace('{rows}', totalRows.toLocaleString()),
      detail:
        outputDir +
        (result.errors.length > 0
          ? `\n\n${L().detailBulkExportErrors}\n${result.errors.map((e) => `• ${e.label}: ${e.error}`).join('\n')}`
          : ''),
      buttons: [L().btnOk, L().btnOpenFolder],
      defaultId: 0,
      noLink: true,
    }).then((res) => {
      if (res.response === 1) void shell.openPath(outputDir);
    });
    return result;
  });

  registerHandle(
    IPC.exportHtmlReport,
    async (
      _e,
      input: ExportHtmlReportInput,
    ): Promise<ExportHtmlReportResult> => {
      let filePath = input.filePath;
      if (!filePath) {
        const res = await dialog.showSaveDialog(mainWindow!, {
          defaultPath: exportFileName('report', 'html'),
          filters: [{ name: L().filterHtmlReport, extensions: ['html'] }],
        });
        if (res.canceled || !res.filePath) {
          return { filePath: '', bytesWritten: 0 };
        }
        filePath = res.filePath;
      }
      const result = await exportHtmlReport(getDb(), filePath, {
        startUrl: getDb().getMeta('lastStartUrl') ?? '',
        branding: readReportBranding(),
        data: await htmlReportDataFor(currentSession(), DEFAULT_MAX_URLS_PER_ISSUE),
      });
      if (mainWindow) {
        await dialog.showMessageBox(mainWindow, {
          type: 'info',
          title: L().dlgHtmlReportSavedTitle,
          message: L().msgHtmlReportWritten.replace(
            '{size}',
            (result.bytesWritten / 1024).toFixed(1),
          ),
          detail: result.filePath,
          buttons: [L().btnOk],
          noLink: true,
        });
      }
      return result;
    },
  );

  registerHandle(
    IPC.exportIssues,
    async (_e, input: ExportIssuesInput): Promise<ExportIssuesResult> => {
      let filePath = input.filePath;
      if (!filePath) {
        const res = await dialog.showSaveDialog(mainWindow!, {
          defaultPath: exportFileName('issues', 'xlsx'),
          filters: [
            { name: L().filterExcelWorkbook, extensions: ['xlsx'] },
            { name: 'CSV (UTF-8)', extensions: ['csv'] },
          ],
        });
        if (res.canceled || !res.filePath) return { filePath: '', issues: 0, rowsWritten: 0 };
        filePath = res.filePath;
      }
      const result = await exportIssues(getDb(), filePath, {
        format: filePath.toLowerCase().endsWith('.csv') ? 'csv' : 'xlsx',
        counts: await reportCountsFor(currentSession()),
      });
      if (mainWindow) {
        await dialog
          .showMessageBox(mainWindow, {
            type: 'info',
            title: L().dlgIssuesExportSavedTitle,
            message: L()
              .msgIssuesExportWritten.replace('{issues}', result.issues.toLocaleString())
              .replace('{rows}', result.rowsWritten.toLocaleString()),
            detail: result.filePath,
            buttons: [L().btnOk, L().btnOpenFolder],
            defaultId: 0,
            noLink: true,
          })
          .then((res) => {
            if (res.response === 1) shell.showItemInFolder(result.filePath);
          });
      }
      return result;
    },
  );

  registerHandle(
    IPC.sitemapGenerate,
    async (_e, input: SitemapGenerateInput): Promise<SitemapGenerateResult> => {
      let filePath = input.filePath;
      const variant = input.variant ?? 'standard';
      const gzip = input.gzip ?? false;
      if (!filePath) {
        const baseName =
          variant === 'image'
            ? 'sitemap-images.xml'
            : variant === 'hreflang'
              ? 'sitemap-hreflang.xml'
              : variant === 'news'
                ? 'sitemap-news.xml'
                : variant === 'video'
                  ? 'sitemap-video.xml'
                  : 'sitemap.xml';
        const defaultPath = gzip ? `${baseName}.gz` : baseName;
        const res = await dialog.showSaveDialog(mainWindow!, {
          defaultPath,
          filters: [
            gzip
              ? { name: L().filterGzXmlSitemap, extensions: ['xml.gz', 'gz'] }
              : { name: L().filterXmlSitemap, extensions: ['xml'] },
          ],
        });
        if (res.canceled || !res.filePath) {
          return { filePath: '', urlsWritten: 0, truncated: false };
        }
        filePath = res.filePath;
      }
      const result = await exportSitemap(getDb(), filePath, {
        variant,
        gzip,
        splitAtUrlCount: input.splitAtUrlCount,
        baseUrl: getDb().getMeta('lastStartUrl') ?? undefined,
      });
      if (mainWindow) {
        const detail = result.sharded
          ? `${L().detailSitemapParts.replace(
              '{parts}',
              String(result.files.length - 1),
            )}\n${result.files.join('\n')}`
          : result.files[0] ?? filePath;
        await dialog.showMessageBox(mainWindow, {
          type: result.truncated ? 'warning' : 'info',
          title: L().dlgSitemapGeneratedTitle,
          message: result.sharded
            ? L()
                .msgSitemapSharded.replace(
                  '{urls}',
                  result.urlsWritten.toLocaleString(),
                )
                .replace('{parts}', String(result.files.length - 1))
            : (result.truncated
                ? L().msgSitemapWrittenTruncated
                : L().msgSitemapWritten
              ).replace('{urls}', result.urlsWritten.toLocaleString()),
          detail,
          buttons: [L().btnOk],
          noLink: true,
        });
      }
      return {
        filePath,
        files: result.files,
        urlsWritten: result.urlsWritten,
        truncated: result.truncated,
        sharded: result.sharded,
      };
    },
  );

  // File → Compare With Previous Crawl: the snapshot a scheduled / CLI
  // crawl with Auto Compare took before it replaced the previous crawl.
  registerHandle(
    IPC.compareWithPrevious,
    (): Promise<PreviousCrawlComparison | null> => compareWithPreviousViaPool(currentSession()),
  );

  // Settings → Webhook → Send test: one message in the chosen format, so a
  // Slack / Discord / Teams setup can be checked without running a crawl.
  registerHandle(
    IPC.webhookTest,
    async (_e, url: unknown, format: unknown): Promise<WebhookTestResult> => {
      const target = typeof url === 'string' ? url.trim() : '';
      const chosen: WebhookFormat = (WEBHOOK_FORMATS as readonly string[]).includes(String(format))
        ? (format as WebhookFormat)
        : 'auto';
      const resolved = resolveWebhookFormat(target, chosen);
      if (!/^https?:\/\//i.test(target)) {
        return { ok: false, status: null, detail: 'invalid-url', format: resolved };
      }
      const r = await postWebhookMessage(
        target,
        chosen,
        { event: 'test', message: 'FreeCrawl SEO webhook test', sentAt: new Date().toISOString() },
        {
          title: 'FreeCrawl SEO: webhook test',
          facts: [{ label: 'Format', value: resolved }],
          sections: [
            {
              title: 'It works',
              lines: ['Crawl-finished and scheduled-crawl notifications will arrive here.'],
            },
          ],
          tone: 'good',
        },
      );
      logger.log(
        r.ok ? 'info' : 'warn',
        'main',
        `Webhook test (${r.format}) to ${redactUrlSecrets(target)}: ${r.ok ? 'delivered' : 'failed'} (status ${r.status ?? 'n/a'})`,
      );
      return { ok: r.ok, status: r.status, detail: r.detail.slice(0, 300), format: r.format };
    },
  );

  registerHandle(
    IPC.compareLoad,
    async (_e, input: CompareLoadInput): Promise<CompareLoadResult> => {
      let filePath = input.filePath;
      if (!filePath) {
        const res = await dialog.showOpenDialog(mainWindow!, {
          title: L().dlgCompareWithProjectTitle,
          properties: ['openFile'],
          filters: [
            { name: L().filterFreeCrawlProject, extensions: ['seoproject', 'sqlite', 'db'] },
            { name: L().filterAllFiles, extensions: ['*'] },
          ],
        });
        if (res.canceled || res.filePaths.length === 0) {
          return {
            filePath: '',
            totalA: 0,
            totalB: 0,
            counts: {
              added: 0,
              removed: 0,
              status: 0,
              title: 0,
              meta: 0,
              h1: 0,
              canonical: 0,
              indexability: 0,
              response_time: 0,
            },
            samples: [],
          };
        }
        filePath = res.filePaths[0]!;
      }
      const summary = await withCompareSource(filePath, (otherDb) =>
        compareCrawls(getDb(), otherDb),
      );
      return {
        filePath,
        totalA: summary.totalA,
        totalB: summary.totalB,
        counts: summary.counts,
        samples: summary.samples,
      };
    },
  );

  registerHandle(
    IPC.crawlPath,
    async (_e, input: CrawlPathInput): Promise<CrawlPathResult> =>
      callReaderOrFallback<CrawlPathResult>('crawlPath', [input.urlId], () =>
        getDb().crawlPath(input.urlId),
      ),
  );

  registerHandle(
    IPC.graphSnapshot,
    async (_e, input: GraphSnapshotInput): Promise<GraphSnapshotResult> => {
      const nodeLimit = input.nodeLimit ?? 1000;
      return callReaderOrFallback<GraphSnapshotResult>(
        'graphSnapshot',
        [nodeLimit],
        () => getDb().graphSnapshot(nodeLimit),
      );
    },
  );

  registerHandle(
    IPC.topAnchorTexts,
    async (_e, limit: number | undefined): Promise<AnchorTextRow[]> => {
      const n = limit ?? 200;
      return callReaderOrFallback<AnchorTextRow[]>('topAnchorTexts', [n], () =>
        getDb().topAnchorTexts(n),
      );
    },
  );
}

// Install console / crash hooks before anything else runs, so even the
// earliest startup noise (migration warnings, undici deprecations) is
// captured in the in-app log window.
logger.installGlobalHooks();
logger.log('info', 'main', `App bootstrap — Node ${process.version} on ${process.platform}`);

// Before any window exists, so every renderer this process ever creates is
// covered — including the popups and any window added later.
installWebContentsPolicy();

// Renaming the app is not cosmetic. Electron names the userData folder after
// `app.name` when it first resolves it, so v1.1.8, which renamed the app here
// unconditionally, moved everyone to an empty folder: settings, saved
// credentials and the Google connection stayed behind in the old one. Every
// earlier version, installed or from source, ran under package.json's
// workspace id, so an install that already has that folder keeps the name
// and finds everything where it was; only a fresh install takes the product
// name. Nothing the user sees depends on it: the menus and the About panel
// use PRODUCT_NAME, and every dialog has a title. The MCP server looks in
// both folders (apps/mcp-server/src/project-resolver.ts).
const LEGACY_APP_NAME = '@freecrawl/desktop';
if (!existsSync(join(app.getPath('appData'), LEGACY_APP_NAME))) {
  app.setName(PRODUCT_NAME);
}
if (process.platform === 'darwin') {
  app.setAboutPanelOptions({ applicationName: PRODUCT_NAME, applicationVersion: app.getVersion() });
}

// Single-instance guard. Without this, double-clicking the launcher
// shortcut while the app is already open spawns a second Electron
// process that races for the same userData/Cache/GPUCache directories
// and produces the "Unable to move the cache: Erişim engellendi (0x5)"
// errors on stderr. The second instance is told to quit; the original
// window is brought to focus so the user gets the expected behaviour.
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    // V1 Faz 8 — File association on Windows/Linux. A double-click on
    // a `.seoproject` while the app is already running spawns a second
    // process whose `argv` carries the path; this handler opens it in
    // the existing window.
    const path = pickProjectPathFromArgv(argv);
    if (path) {
      if (mainWindow) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.focus();
      }
      openProjectAtPath(path).catch((err: unknown) => {
        logger.log(
          'warn',
          'main',
          `Open project from second-instance argv failed: ${(err as Error).message}`,
        );
      });
      return;
    }
    // Faz B — plain re-launch (the user clicked the shortcut / ran the exe
    // again with no file argument). Rather than silently focusing the
    // primary window and letting the doomed second process die on cache
    // errors, honour the obvious intent: open a fresh, independent project
    // window in THIS running instance. Same result as File → New Project
    // Window (Ctrl/Cmd+Shift+N).
    createProjectWindow();
  });
}

// V1 Faz 8 — macOS file-association entry point. `open-file` fires
// before `whenReady` on cold-start double-clicks, so we stash the path
// and replay it after the main window is created.
let pendingOpenFilePath: string | null = null;
app.on('open-file', (event, filePath) => {
  event.preventDefault();
  if (mainWindow) {
    openProjectAtPath(filePath).catch((err: unknown) => {
      logger.log('warn', 'main', `Open project from open-file event failed: ${(err as Error).message}`);
    });
  } else {
    pendingOpenFilePath = filePath;
  }
});

/**
 * Extract a `.seoproject` (or .sqlite / .db) path from a process argv
 * array. Returns null when nothing usable was passed (the common
 * desktop-shortcut launch). The first matching path wins.
 */
function pickProjectPathFromArgv(argv: readonly string[]): string | null {
  for (const a of argv) {
    if (typeof a !== 'string') continue;
    if (a.startsWith('-')) continue;
    if (/\.(seoproject|sqlite|db)$/i.test(a) && existsSync(a)) return a;
  }
  return null;
}

// Suppress Chromium's GPU disk cache. Windows users whose %APPDATA%
// is synced by OneDrive / Dropbox / antivirus real-time scanners hit
// transient ACCESS_DENIED errors when Chromium tries to rotate or
// move its GPU shader cache. The cache only affects shader-compile
// warm-up time on second launch (~50 ms) so disabling it costs us
// nothing, while it removes a recurring source of stderr noise and
// startup-time errors.
app.commandLine.appendSwitch('disable-gpu-disk-cache');
app.commandLine.appendSwitch('disable-features', 'HardwareMediaKeyHandling');

// V2 Faz 1 — Point Playwright at the browsers shipped inside the
// installer (or at the writable cache we download into). Playwright's
// registry reads PLAYWRIGHT_BROWSERS_PATH once, while its module is
// evaluated, so this must happen before the first `import('playwright')`
// — which is why `BrowserPool` loads Playwright lazily rather than at
// module scope.
//
// The outcome is only *recorded* here: disk logging isn't up until
// `app.whenReady()`, and anything logged before that never reaches the
// file. Which browser cache was chosen is the first thing worth knowing
// when a user reports "JS rendering doesn't work", so it's replayed
// below once the log file exists.
let browserCacheDecision: string;
try {
  browserCacheDecision = setupPlaywrightBrowsersPath();
} catch (err) {
  browserCacheDecision = `resolution failed: ${(err as Error).message} — using Playwright defaults`;
}

/**
 * One line of host facts for the top of debug.txt. Half of "why is it
 * slow for this user" is answered by RAM, core count and Electron
 * version — none of which a remote user thinks to mention.
 */
function describeHostEnvironment(): string {
  const v = process.versions;
  return (
    `app=${app.getVersion()} electron=${v.electron ?? '?'} node=${v.node} ` +
    `chrome=${v.chrome ?? '?'} os=${process.platform} ${release()} ${process.arch} ` +
    `cpus=${cpus().length} mem=${Math.round(totalmem() / 1073741824)}GB ` +
    `locale=${app.getLocale()} packaged=${app.isPackaged}`
  );
}

void app.whenReady().then(async () => {
  // Disk logging is bootstrapped after `app.whenReady()` — `getPath('userData')`
  // is only valid post-ready. Prior log lines are still in the ring buffer
  // and will be flushed to disk lazily via subsequent writes.
  try {
    logger.initFileLogging(app.getPath('userData'));
    const logFile = logger.getCurrentLogFile();
    if (logFile) logger.log('info', 'main', `Disk log file: ${logFile}`);
  } catch (err) {
    logger.log('warn', 'main', `Disk logging unavailable: ${(err as Error).message}`);
  }
  // Boot the freeze-watchdog before anything else CPU-heavy. The
  // worker writes to `<userData>/debug.txt` (separate from the
  // regular structured log so users + dev can grep stalls without
  // noise from normal app events).
  try {
    const debugPath = join(app.getPath('userData'), 'debug.txt');
    freezeWatchdog.init(debugPath, describeHostEnvironment());
    // Errors and non-crawler warnings get a copy in debug.txt, so the one
    // file a user sends carries the stall AND the `database is locked` or
    // worker exit that sat next to it in the main log.
    logger.setDebugMirror((line) => freezeWatchdog.note(line));
    freezeWatchdog.setStatsProvider(() => {
      const s = dbWriterPool.pendingStats();
      return { writerPending: s.count, writerOldestMs: s.oldestMs };
    });
  } catch (err) {
    logger.log('warn', 'main', `freeze-watchdog init failed: ${(err as Error).message}`);
  }
  freezeWatchdog.setMainOp('boot');
  // Spawn the parser worker pool so cheerio runs off the main thread.
  // Falls back to inline parseHtml automatically when init fails on a
  // constrained host (the pool's `parse()` rejects, the dispatch
  // helper below catches and falls back).
  try {
    parserPool.init();
  } catch (err) {
    logger.log(
      'warn',
      'main',
      `parser-pool init failed: ${(err as Error).message} — falling back to inline parseHtml.`,
    );
  }
  loadPrefs();
  // The scratch project left by the previous run opens on the main thread
  // at the window's first IPC, migrating there if this version added any.
  // Upgrade it first, on a worker, before IPC can reach it. It is wiped as
  // soon as it opens, so its crawl rows are dropped instead of rewritten:
  // milliseconds, where upgrading a large crawl could take seconds.
  //
  // Compacted here too. Wiping it never made the file smaller, so it stayed
  // the size of the largest crawl it had ever held (a 20 GB file with no
  // rows was seen). Once the rows are gone a VACUUM copies almost nothing,
  // and the main-thread wipe that follows finds the tables already empty.
  setAsideForeignScratch();
  if (prefsCache['storageMode'] !== 'ram') {
    try {
      await upgradeProjectOffThread(defaultSession.scratchPath ?? defaultScratchPath(), {
        discardCrawlData: true,
        compact: true,
      });
    } catch (err) {
      logger.log(
        'warn',
        'main',
        `Scratch project upgrade failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  rebuildMenu();
  registerIpc();
  createWindow();
  logger.log('info', 'main', `App ready — version ${app.getVersion()}`);
  logger.log('info', 'playwright', `Browser cache: ${browserCacheDecision}`);
  freezeWatchdog.setMainOp('idle');

  // Thermal-adaptive crawl throttling — macOS-only (Electron emits
  // `thermal-state-change` only on macOS; other platforms never fire it).
  // See applyThermalStateToCrawlers for the state → concurrency mapping.
  if (process.platform === 'darwin') {
    powerMonitor.on('thermal-state-change', (details) => {
      logger.log('info', 'main', `Thermal state → ${details.state}`);
      applyThermalStateToCrawlers(details.state);
    });
  }

  // Open the localhost MCP bridge so Claude Code / Claude Desktop can
  // drive crawls + poll progress against this running instance. Bind
  // failure is logged but non-fatal: the desktop app keeps working,
  // only MCP-driven crawl control is disabled.
  try {
    const bridge = await startMcpBridge({
      userDataDir: app.getPath('userData'),
      getCapabilities: (): BridgeCapabilities => ({
        bridgeVersion: BRIDGE_PROTOCOL_VERSION,
        appVersion: app.getVersion(),
        features: [
          BRIDGE_FEATURES.crawlLease,
          BRIDGE_FEATURES.crawlQueue,
          BRIDGE_FEATURES.sessions,
        ],
        limits: {
          maxHeadlessSessions: maxHeadlessSessions(),
          maxQueueDepth: 4,
          sessionIdleTtlMs: sessionIdleTtlMs(),
        },
      }),
      getDatabases: bridgeDatabases,
      startCrawl: async (
        input: McpStartCrawlInput,
        ctx: BridgeRequestContext,
      ): Promise<BridgeResult<McpStartCrawlResult>> => {
        const found = resolveBridgeSessionOrError(ctx);
        if ('error' in found) return found;
        const sess = found;
        if (!crawlController) {
          return makeBridgeError(
            'internal-error',
            'IPC handlers not registered yet — try again in a moment.',
          );
        }
        // On this desktop-bound (primary) session projectPath is verify-only:
        // a path that doesn't match the desktop's open document is refused
        // rather than silently writing to the wrong project. Real per-agent
        // isolation (your own file in a headless session) is available now via
        // `session_create` — route isolated crawls there, not through here.
        const requestedPath =
          typeof input.projectPath === 'string' ? input.projectPath.trim() : '';
        if (requestedPath) {
          const openPath = sess.currentProjectPath;
          const sameFile =
            openPath &&
            resolvePath(openPath).toLowerCase() ===
              resolvePath(requestedPath).toLowerCase();
          if (!sameFile) {
            return makeBridgeError(
              'project-locked',
              `This desktop session is bound to '${openPath || '(unsaved scratch project)'}', ` +
                `not '${requestedPath}'. For an isolated per-agent project, open it with ` +
                `session_create (headless session); on this desktop-bound session target the ` +
                `open project or omit projectPath.`,
              {
                sessionId: ctx.sessionId,
                openProjectPath: openPath || null,
                requestedProjectPath: requestedPath,
              },
            );
          }
        }
        // Resolve the crawl mode up front: list mode has no start URL, so
        // both the lease label and the "is there anything to crawl" check
        // depend on it.
        const savedMode = sess.lastCrawlConfig?.mode ?? 'spider';
        const requestedMode =
          input.mode === 'spider' || input.mode === 'list' || input.mode === 'sitemap'
            ? input.mode
            : undefined;
        const mode: CrawlMode =
          requestedMode ??
          (input.urlList !== undefined
            ? 'list'
            : input.startUrl !== undefined && savedMode === 'list'
              ? 'spider'
              : savedMode);
        const listUrls =
          mode === 'list'
            ? cleanBridgeUrlList(input.urlList ?? sess.lastCrawlConfig?.urlList ?? [])
            : [];
        if (mode === 'list' && listUrls.length === 0) {
          return makeBridgeError(
            'bad-request',
            'List mode needs at least one http(s) URL — pass `urlList`, or save a list in the desktop app first.',
          );
        }
        const resolveConfig = (
          savedBase: CrawlConfig | null,
          overrides: Partial<CrawlConfig>,
        ): CrawlConfig => {
          const base: CrawlConfig = savedBase ?? { ...DEFAULT_CRAWL_CONFIG };
          return keepStoredSecrets(
            {
              ...base,
              ...overrides,
              mode,
              ...(mode === 'list' ? { urlList: listUrls } : {}),
              startUrl: (input.startUrl ?? base.startUrl ?? '').trim(),
            },
            base,
          );
        };
        // Check the whole request before taking the crawl slot: a call that
        // cannot run must not wait in the queue, or stop someone's crawl to
        // take over.
        let overrides: Partial<CrawlConfig>;
        let planned: CrawlConfig;
        try {
          overrides = coerceAgentOverrides(input.configOverrides);
          planned = resolveConfig(sess.lastCrawlConfig, overrides);
          assertRunnableConfig(planned);
        } catch (err) {
          return makeBridgeError('bad-request', (err as Error).message);
        }
        if (mode !== 'list') {
          if (!planned.startUrl) {
            return makeBridgeError(
              'bad-request',
              'startUrl is empty — pass it in the request or run a crawl from the desktop UI at least once so the bridge has a saved default.',
            );
          }
          const problem = startUrlProblem(planned.startUrl);
          if (problem) return makeBridgeError('bad-request', problem);
        }
        // The launch would ask the user to download the browser and leave the
        // agent waiting for the answer.
        if (
          planned.renderingMode === 'js' &&
          !planned.jsRender.browserChannel &&
          !chromiumInstalled()
        ) {
          return makeBridgeError(
            'unsupported-feature',
            'JavaScript rendering is on, but its browser is not installed. Start one crawl with ' +
              'JavaScript rendering from the desktop app to download it, or pass ' +
              "configOverrides: { renderingMode: 'text' }.",
          );
        }
        // Arbitrate the crawl slot before launching anything.
        const startUrlForLease = mode === 'list' ? (listUrls[0] ?? '') : planned.startUrl;
        const gate = await sessionRegistry.acquireCrawl(ctx.sessionId, {
          clientId: ctx.clientId,
          startUrl: startUrlForLease,
          onBusy: input.onBusy,
          queueTimeoutMs: input.queueTimeoutMs,
        });
        if (!gate.ok) return makeBridgeError(gate.error, gate.message, gate.details);
        if (gate.queued && ctx.clientGone?.()) {
          sessionRegistry.releaseCrawl(ctx.sessionId, gate.crawlId);
          return makeBridgeError('queue-timeout', 'The client disconnected while it was queued.');
        }
        // We hold the lease; launch under the target session.
        try {
          return await runInBridgeSession(sess, async () => {
            const savedBase = sess.lastCrawlConfig;
            const resolved = resolveConfig(savedBase, overrides);
            if (gate.tookOver) {
              logger.log(
                'warn',
                'mcp-bridge',
                `Client ${ctx.clientId ?? '(anonymous)'} took over the running crawl in session '${ctx.sessionId}'.`,
              );
            }
            try {
              await crawlController!.launchCrawl(resolved);
            } catch (err) {
              // The launch stores its config before the crawler reads it. Put
              // the previous one back, or every later crawl inherits the
              // settings that just failed.
              sess.lastCrawlConfig = savedBase;
              try {
                sess
                  .getDb()
                  .setMeta(
                    'lastCrawlConfig',
                    savedBase ? serializeConfigWithEncryptedSecrets(savedBase) : '',
                  );
              } catch {
                /* the launch error below is the one to report */
              }
              throw err;
            }
            sess.currentCrawlId = gate.crawlId;
            return {
              ok: true,
              crawlId: gate.crawlId,
              sessionId: ctx.sessionId,
              config: configForAgent(resolved),
              queued: gate.queued,
              waitedMs: gate.waitedMs,
            } satisfies McpStartCrawlResult;
          });
        } catch (err) {
          sessionRegistry.releaseCrawl(ctx.sessionId, gate.crawlId);
          return makeBridgeError(
            'internal-error',
            err instanceof Error ? err.message : 'crawl launch failed',
          );
        }
      },
      stopCrawl: (ctx, opts) => bridgeControlCrawl(ctx, opts, 'stop'),
      pauseCrawl: (ctx, opts) => bridgeControlCrawl(ctx, opts, 'pause'),
      resumeCrawl: (ctx, opts) => bridgeControlCrawl(ctx, opts, 'resume'),
      clearCrawl: async (ctx, opts): Promise<BridgeResult<{ ok: true }>> => {
        const found = resolveBridgeSessionOrError(ctx);
        if ('error' in found) return found;
        const sess = found;
        if (!crawlController) {
          return makeBridgeError('internal-error', 'IPC handlers not registered yet.');
        }
        const lease = sessionRegistry.peekLease(ctx.sessionId);
        if (lease && !opts.force && !sessionRegistry.isOwner(ctx.sessionId, ctx.clientId)) {
          return makeBridgeError(
            'crawl-not-owned',
            `A crawl owned by another client is running in session '${ctx.sessionId}'. ` +
              `Pass force:true to clear anyway, or wait for it to finish.`,
            { sessionId: ctx.sessionId, crawlId: lease.crawlId },
          );
        }
        // Guard the desktop window's own project: clearing wipes it with no
        // undo, so refuse when it has unsaved user work unless forced.
        if (sess === defaultSession && sess.dirty && !opts.force) {
          return makeBridgeError(
            'project-locked',
            `The desktop window has unsaved work in its project; clear_crawl would erase it ` +
              `with no undo. Pass force:true to clear anyway (or use your own session once ` +
              `headless sessions are available).`,
            { sessionId: ctx.sessionId },
          );
        }
        await runInBridgeSession(sess, () => crawlController!.clearCrawl());
        releaseSessionLease(sess);
        return { ok: true };
      },
      // Actions are dispatched by name and bound to the request's session, so
      // a headless agent's export/query hits ITS project's DB, not the desktop
      // window's. crawlController is populated in registerIpc() (which runs
      // before the bridge starts), so these lazy lookups are always resolved.
      hasAction: bridgeHasAction,
      runAction: bridgeRunAction,
      createSession: bridgeCreateSession,
      closeSession: bridgeCloseSession,
      saveSession: bridgeSaveSession,
      listSessions: bridgeListSessions,
      getCrawlProgress: (ctx): BridgeResult<BridgeProgressResult> => {
        const sess = resolveBridgeSessionOrError(ctx);
        if ('error' in sess) return sess;
        const lease = sessionRegistry.peekLease(ctx.sessionId);
        return {
          progress: sess.latestProgress,
          error: sess.latestCrawlError,
          crawlId: sess.currentCrawlId ?? lease?.crawlId ?? null,
          sessionId: ctx.sessionId,
          ownerClientId: lease?.ownerClientId ?? null,
          ownedByCaller: lease
            ? sessionRegistry.isOwner(ctx.sessionId, ctx.clientId)
            : false,
        };
      },
      getProjectInfo: (ctx) => {
        const sess = resolveBridgeSessionOrError(ctx);
        if ('error' in sess) return sess;
        let urlsCrawled = 0;
        try {
          urlsCrawled = sess.getDb().countUrls();
        } catch {
          urlsCrawled = 0;
        }
        return { projectPath: sess.currentProjectPath || null, urlsCrawled };
      },
      log: (level, msg) => logger.log(level, 'mcp-bridge', msg),
    });
    if (bridge) {
      logger.log(
        'info',
        'mcp-bridge',
        `MCP bridge ready on 127.0.0.1:${bridge.port}. Discovery file written to userData/mcp-bridge.json.`,
      );
      // Start reaping idle headless agent sessions once the bridge is live.
      startSessionReaper();
    }
  } catch (err) {
    logger.log(
      'warn',
      'mcp-bridge',
      `MCP bridge failed to start: ${err instanceof Error ? err.message : String(err)} — MCP crawl control disabled this session.`,
    );
  }

  // One-shot silent update check 8 s after launch. Ignores network /
  // up-to-date outcomes (no popup), only opens the Update Available
  // dialog when there is a newer release that hasn't been dismissed.
  // The 8 s delay lets the renderer finish first paint so the prompt
  // doesn't compete with the loading UI.
  setTimeout(() => {
    void checkForUpdates({ silent: true });
  }, 8_000);

  // V2 Faz 1 — Provision the JS-rendering browser without the user ever
  // touching a terminal. Normally the installer already carries a
  // matching Chromium and this is a no-op; it only downloads when the
  // bundle is absent or was built for a different CPU architecture.
  // Delayed past first paint so the download never competes with the
  // window opening, and deliberately not awaited — a slow or failed
  // download must not hold up anything else.
  setTimeout(() => {
    void ensureBrowsersAtStartup();
  }, 12_000);

  // Reclaim working copies left behind by a previous crash. Anything a
  // live session is using is passed in as `keep`; on a cold start the
  // only live one is whatever the default session already resolved.
  try {
    sweepStaleWorkingCopies(liveWorkingPaths());
  } catch (err) {
    logger.log('warn', 'main', `startup working-copy sweep failed: ${(err as Error).message}`);
  }

  // V1 Faz 6 — start the in-app crawl scheduler. The tick is a no-op
  // until the user configures a schedule via the Scheduled Crawl
  // dialog, so it's safe to leave running for the lifetime of the app.
  startScheduler();

  // V1 Faz 8 — Cold-start file association. On Windows/Linux the OS
  // appends the double-clicked file path to argv; on macOS it arrived
  // via the `open-file` event before this point and is parked in
  // `pendingOpenFilePath`. Either way, open it now that the window and
  // DB layer are ready.
  const coldStartPath =
    pendingOpenFilePath ?? pickProjectPathFromArgv(process.argv);
  pendingOpenFilePath = null;
  if (coldStartPath) {
    try {
      await openProjectAtPath(coldStartPath);
    } catch (err) {
      logger.log(
        'warn',
        'main',
        `Open project from cold-start argv failed: ${(err as Error).message}`,
      );
    }
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

// Full teardown — DB, worker pools, watchdog, MCP bridge, prefs flush.
// This lives in `before-quit`, NOT `window-all-closed`: on macOS the app
// stays resident after its window closes (standard platform behaviour),
// and terminating the worker pools there would make a later reopen from
// the dock throw `cannot init after terminate()`. Runs exactly once.
let shutdownComplete = false;
function performShutdown(): void {
  if (shutdownComplete) return;
  shutdownComplete = true;
  // Stop an in-flight browser download — otherwise the detached child
  // keeps writing into the cache after the app window is gone.
  abortChromiumInstall();
  // Kill every MCP server child process — they are ours, and an orphaned
  // stdio server would keep running after the app window is gone.
  mcpClient.disconnectAll();
  // Drop the tray so its icon doesn't linger after quit.
  if (tray) {
    try {
      tray.destroy();
    } catch {
      /* already gone */
    }
    tray = null;
  }
  // Close ancillary popup windows first so their renderers can flush
  // any in-flight IPC before the worker pools shut down.
  if (visualizationWindow && !visualizationWindow.isDestroyed()) {
    try {
      visualizationWindow.close();
    } catch {
      /* ignore */
    }
    visualizationWindow = null;
  }
  if (logAnalyzerWindow && !logAnalyzerWindow.isDestroyed()) {
    try {
      logAnalyzerWindow.close();
    } catch {
      /* ignore */
    }
    logAnalyzerWindow = null;
  }
  const shutdownSession = currentSession();
  shutdownSession.activeCrawler?.stop();
  // V2 Faz 1 — Tear down Playwright before worker pools so a hung
  // Chromium process can't keep the app alive after the renderer
  // window closes.
  const shutdownPool = shutdownSession.activeBrowserPool;
  if (shutdownPool) {
    shutdownSession.activeBrowserPool = null;
    void shutdownPool.close().catch(() => {});
  }
  stopScheduler();
  stopSessionReaper();
  // Tear down the MCP bridge first so any in-flight HTTP calls fail
  // fast rather than racing with the DB shutdown that follows.
  try {
    stopMcpBridge();
  } catch {
    /* best-effort */
  }
  // Dispose every headless agent session (stops its crawl, disposes pools,
  // removes its scratch DB) so a quit mid-agent-run leaves nothing behind.
  for (const sess of [...headlessSessions.values()]) {
    void destroyHeadlessSession(sess);
  }
  freezeWatchdog.setMainOp('shutdown');
  void freezeWatchdog.terminate();
  void parserPool.terminate();
  // Terminate the read-only worker BEFORE closing the writer connection.
  // Order matters on Windows: SQLite holds a file lock per connection
  // and the writer's WAL checkpoint at close-time can stall if a
  // reader is still mid-query.
  void dbReaderPool.terminate();
  void dbWriterPool.terminate();
  shutdownSession.db?.close();
  shutdownSession.db = null;
  flushPrefs();
  // Flush the disk log stream before exit so the last lines aren't lost
  // if the OS kills the process during a Quit-All cycle.
  logger.flushFileLogging();
}

/** Every windowed session that still holds unsaved crawl results. Headless
 *  agent sessions are excluded: they own no document and are disposed by
 *  `performShutdown` itself. */
function anyUnsavedWindowSession(): boolean {
  const windowed = new Set<ProjectSession>([defaultSession, ...sessionsByWc.values()]);
  for (const s of windowed) if (s.dirty) return true;
  return false;
}

/** A quit was requested and is waiting on the unsaved-changes prompts. */
let quitRequested = false;

/** Called by `attachUnsavedGuard` when the user declines to close, so a
 *  cancelled Cmd/Ctrl+Q doesn't leave a quit armed behind it. */
function cancelPendingQuit(): void {
  quitRequested = false;
}

app.on('before-quit', (event) => {
  // The unsaved-changes prompt lives on each window's `close` handler, and
  // Electron runs those AFTER `before-quit`. Tearing the backend down here
  // first meant a user who answered "Cancel" was left with a running app
  // whose DB was closed and whose worker pools were permanently terminated:
  // the next DB touch re-entered `getDb()`'s cold-start path and `reset()`
  // wiped the crawl — and answering "Save" instead vacuumed that freshly
  // emptied database over the user's `.seoproject`.
  //
  // So when anything is unsaved, cancel this quit without touching a thing
  // and let the windows run their own guard. If the user accepts, the guard
  // clears `dirty` and closes the window; `window-all-closed` then re-quits
  // and this handler falls through to the real teardown.
  if (!shutdownComplete && anyUnsavedWindowSession()) {
    event.preventDefault();
    quitRequested = true;
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.close();
    }
    return;
  }
  performShutdown();
});

app.on('window-all-closed', () => {
  // Stop any active crawl when the UI goes away, but keep the DB and
  // worker pools alive so macOS reopen-from-dock works. The full
  // teardown happens in `before-quit`.
  currentSession().activeCrawler?.stop();
  // `quitRequested` covers macOS, where closing the last window normally
  // leaves the app resident — but here the user did ask to quit, and the
  // windows only closed because they cleared the unsaved-changes prompt.
  if (process.platform !== 'darwin' || quitRequested) app.quit();
});
