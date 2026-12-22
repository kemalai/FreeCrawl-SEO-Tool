import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { isMainThread } from 'node:worker_threads';
import * as zlib from 'node:zlib';
import type {
  MobileParityDiff,
  AdvancedFilter,
  BrokenLinkRow,
  ContentKind,
  CrawlSummary,
  CrawlUrlRow,
  DiscoveredImage,
  DiscoveredLink,
  DiscoveredResource,
  DuplicateClusterRow,
  FilterClause,
  FilterField,
  ImageRow,
  ImagesSortKey,
  Indexability,
  InlinkRow,
  IssueUrlSample,
  OutlinkRow,
  OverviewCounts,
  Soft404ProbeResult,
  PerformanceBudgetConfig,
  PagespeedMetrics,
  PagespeedRow,
  PagespeedStrategy,
  CruxMetrics,
  CruxRow,
  CruxFormFactor,
  SpellingResult,
  SpellingRow,
  SpellingMatch,
  SpellingStatus,
  SpellingEngine,
  GscRow,
  GscPreset,
  Ga4Row,
  MetricaRow,
  MetricaNotice,
  AiProvider,
  AiResult,
  AiRow,
  SeoMetrics,
  SeoProvider,
  SeoResult,
  SeoRow,
  GscInspectionResult,
  UncrawlableLink,
  UncrawlableLinkKind,
  UrlAnalyticsDetail,
  UrlCategory,
  UrlDetail,
  LogIngestInput,
  LogImportSummary,
  LogOverview,
  LogUrlStatRow,
  LogUrlStatsInput,
  LogUrlStatsResult,
  LogBotRow,
  LogStatusRow,
  LogTrendRow,
  LogCrawlBudgetRow,
  LogDiscoveryRow,
  LogThreatCategory,
  LogThreatIpRow,
  LogThreatRow,
  LogThreatsInput,
  LogThreatsResult,
  LogThreatSummary,
} from '@freecrawl/shared-types';
import {
  isUrlMarkColor,
  normalizeUrlNote,
  URL_MARK_NONE,
  type UrlMarkColor,
} from '@freecrawl/shared-types';
import {
  GENERIC_ANCHOR_TEXTS,
  ISSUE_COUNT_KEY,
  ISSUE_GROUPS,
  issueCount,
  issueCategoryForCounter,
  type CompareCategory,
  type CompareDiffRow,
  type IssueCountDelta,
  type PreviousCrawlComparison,
  issueCategoriesBySeverity,
  normalizeDisabledIssues,
  normalizeSeverityOverrides,
  type IssueSeverityOverrides,
  isValidHreflangCode,
  MINHASH_SLOTS,
  MINHASH_BANDS,
  MINHASH_BAND_ROWS,
  minhashSlot,
  minhashSimilarity,
} from '@freecrawl/shared-types';
import { runMigrations, type MigrationProgress } from './migrations.js';
import { READABLE_URL_FN, readableUrl, textMatchSql, urlMatchSql } from './text-match.js';

/** `meta` key holding the JSON list of silenced issue categories. */
export const DISABLED_ISSUES_META_KEY = 'disabledIssues';
export const SEVERITY_OVERRIDES_META_KEY = 'issueSeverityOverrides';
/** `meta` key mirroring `CrawlConfig.dedupePreNormalize` ('1' / '0'). */
export const DEDUPE_PRE_NORMALIZE_META_KEY = 'dedupePreNormalize';
/** JSON `Soft404ProbeResult` of the last crawl's missing-page probe; '' when clean. */
export const SOFT404_PROBE_META_KEY = 'soft404Probe';
/** `project_meta` key set by `recomputeInlinks`; orphans mean nothing before it. */
export const INLINKS_COMPUTED_META_KEY = 'inlinksComputed';
/**
 * Orphan page: an internal 2xx HTML page nothing links to. The start URL
 * is exempt (nothing links to a homepage from inside the site by
 * definition); sitemap-seeded and list-mode pages are exactly the ones
 * this check exists for. Until inlinks were computed every page has
 * `inlinks = 0`, so the check flags nothing rather than every page.
 * Both start-URL keys are exempt: `lastStartUrl` is what the user typed
 * (desktop only), `startUrl` the address it resolved to (every crawler,
 * CLI included) — `http://site` typed, `https://site/` crawled.
 */
const ORPHAN_PAGE_SQL = `is_external = 0 AND content_kind = 'html'
  AND status_code >= 200 AND status_code < 300 AND inlinks = 0
  AND url NOT IN (SELECT value FROM project_meta WHERE key IN ('lastStartUrl', 'startUrl'))
  AND EXISTS (SELECT 1 FROM project_meta WHERE key = '${INLINKS_COMPUTED_META_KEY}')`;
const EMPTY_DISABLED: ReadonlySet<UrlCategory> = new Set();

const SPELLING_STATUSES: readonly SpellingStatus[] = [
  'ok',
  'skipped',
  'unsupported',
  'mismatch',
  'error',
];

/**
 * Narrow a stored `spelling_results.status` string. Anything unrecognised
 * — a row written by an older build — reads as "never checked" so the page
 * simply offers itself for a re-run.
 */
function parseSpellingStatus(value: unknown): SpellingStatus | null {
  return typeof value === 'string' &&
    (SPELLING_STATUSES as readonly string[]).includes(value)
    ? (value as SpellingStatus)
    : null;
}

/** Narrow a stored `spelling_results.engine` string. */
function parseSpellingEngine(value: unknown): SpellingEngine | null {
  return value === 'languagetool' || value === 'local' ? value : null;
}

/**
 * Best-effort `Content-Type` → {@link ContentKind} classifier. Used to
 * re-classify external probe stubs (which are inserted as 'other' before the
 * HEAD/GET probe resolves) so the `external:html` / `external:other` filters
 * separate correctly. Returns null when the type is absent/unrecognised so
 * callers can keep the prior value rather than clobbering it with 'other'.
 */
function contentKindFromType(ct: string | null | undefined): ContentKind | null {
  if (!ct) return null;
  const t = ct.toLowerCase();
  if (t.includes('text/html') || t.includes('application/xhtml')) return 'html';
  if (t.includes('text/css')) return 'css';
  if (t.includes('javascript') || t.includes('ecmascript')) return 'js';
  if (t.startsWith('image/')) return 'image';
  if (t.includes('application/pdf')) return 'pdf';
  if (t.includes('font/') || t.includes('woff') || t.includes('application/vnd.ms-fontobject'))
    return 'font';
  return 'other';
}

interface UrlRowDb {
  id: number;
  url: string;
  content_kind: ContentKind;
  status_code: number | null;
  status_text: string | null;
  indexability: Indexability;
  indexability_reason: string | null;
  title: string | null;
  title_length: number | null;
  meta_description: string | null;
  meta_description_length: number | null;
  h1: string | null;
  h1_length: number | null;
  h1_count: number;
  h2_count: number;
  h3_count: number;
  h4_count: number;
  h5_count: number;
  h6_count: number;
  canonical_count: number;
  word_count: number | null;
  canonical: string | null;
  canonical_resolved: string | null;
  canonical_distinct_count: number;
  canonical_cross_domain: number;
  canonical_http: string | null;
  meta_robots: string | null;
  x_robots_tag: string | null;
  content_type: string | null;
  content_length: number | null;
  response_time_ms: number | null;
  depth: number;
  inlinks: number;
  outlinks: number;
  link_score: number | null;
  redirect_target: string | null;
  crawled_at: string;
  is_external: number;
  images_count: number;
  images_missing_alt: number;
  lang: string | null;
  viewport: string | null;
  og_title: string | null;
  og_description: string | null;
  og_image: string | null;
  twitter_card: string | null;
  twitter_title: string | null;
  twitter_description: string | null;
  twitter_image: string | null;
  /** V2 Faz 16 #1 — social image pixel dimensions from the post-crawl
   *  ranged-GET probe. NULL = not probed, 0 = undecodable, >0 = real. */
  og_image_width: number | null;
  og_image_height: number | null;
  twitter_image_width: number | null;
  twitter_image_height: number | null;
  meta_keywords: string | null;
  meta_author: string | null;
  meta_generator: string | null;
  theme_color: string | null;
  hsts: string | null;
  x_frame_options: string | null;
  x_content_type_options: string | null;
  content_encoding: string | null;
  schema_types: string | null;
  schema_block_count: number;
  schema_invalid_count: number;
  pagination_next: string | null;
  pagination_prev: string | null;
  hreflangs: string | null;
  hreflang_count: number;
  videos: string | null;
  amphtml: string | null;
  /** Separate-URL mobile version from `<link rel="alternate" media=…>`. */
  mobile_alternate: string | null;
  /** `charset=` of the HTTP Content-Type header (WHATWG-canonical name). */
  http_charset: string | null;
  /** `<meta charset>` / `http-equiv` declaration (WHATWG-canonical name). */
  meta_charset: string | null;
  /** `<link rel="canonical">` elements inside `<body>` — ignored by search engines. */
  canonical_outside_head: number;
  /** hreflang `<link>` elements inside `<body>` — ignored likewise. */
  hreflang_outside_head: number;
  /** The user's colour mark (`UrlMarkColor`) and note — never written by a crawl. */
  mark_color?: string | null;
  note?: string | null;
  /** Primary language the main-content prose is written in. */
  content_lang: string | null;
  /** 1 when `html[lang]` names a language the prose clearly isn't in. */
  lang_mismatch: number;
  /** Soft 404 evidence: 0 none, 1 not-found wording, 2 the site's 404 template. */
  soft_404: number;
  /** JS-added noindex: 0 none, 1 inline-script evidence, 2 confirmed by rendering. */
  js_noindex: number;
  /** JS-changed `<title>`: 0 none, 1 inline-script evidence, 2 confirmed by rendering. */
  js_title_changed: number;
  /** The title JavaScript sets, when it can be read. */
  js_title: string | null;
  /** 128-byte MinHash signature of the main content (near-duplicate similarity). */
  minhash: Uint8Array | null;
  /** Best estimated similarity (%) to a near-duplicate cluster mate. */
  near_dup_similarity: number | null;
  /** 1 when the page declares `<html ⚡>` / `<html amp>`, else 0. */
  amp_page: number;
  /** JSON string array of AMP smoke-validator error codes. Empty when
   *  not an AMP page or when validation passes. */
  amp_validation_errors: string | null;
  /** V2 Faz 14 #5 — per-URL boilerplate coverage percentage (0-100)
   *  from the sampled post-crawl pass. NULL when the page wasn't in
   *  the sample (body snapshot missing, or sample LIMIT exceeded). */
  boilerplate_coverage: number | null;
  /** V2 Faz 16 — accessibility audit from the JS-render in-page pass.
   *  NULL when not audited; a11y_low_contrast >=0, a11y_focus_suppressed 0/1. */
  a11y_low_contrast: number | null;
  a11y_focus_suppressed: number | null;
  /** Mobile-usability a11y counts (JS-render pass); NULL until audited. */
  a11y_small_font: number | null;
  a11y_tap_targets_small: number | null;
  /** V2 Faz 15 — performance budget verdict bitmask
   *  (1=response, 2=size, 4=LCP, 8=CLS). 0 = within budget,
   *  NULL = budget disabled / page not an internal 200 HTML page. */
  budget_status: number | null;
  favicon: string | null;
  mixed_content_count: number;
  mixed_content_active: number;
  mixed_content_passive: number;
  hreflang_invalid_count: number;
  hreflang_self_ref_missing: number;
  hreflang_self_only?: number;
  hreflang_lang_mismatch?: number;
  hreflang_reciprocity_missing: number;
  hreflang_target_issues: number;
  hreflang_unlinked: number;
  mobile_parity: string | null;
  mobile_parity_diff: number;
  mobile_usable: number;
  mobile_overflow_px: number;
  redirect_chain_length: number;
  redirect_final_url: string | null;
  redirect_loop: number;
  canonical_chain_length: number;
  canonical_final_url: string | null;
  folder_depth: number;
  query_param_count: number;
  csp: string | null;
  referrer_policy: string | null;
  permissions_policy: string | null;
  custom_search_hits: string | null;
  meta_refresh: string | null;
  meta_refresh_url: string | null;
  js_redirect_url: string | null;
  charset: string | null;
  extraction_results: string | null;
  simhash: string | null;
  content_hash: string | null;
  cluster_id: number;
  cluster_size: number;
  title_count: number;
  images_empty_alt: number;
  empty_anchor_count: number;
  empty_href_count?: number;
  apple_touch_icon: string | null;
  manifest_url: string | null;
  feed_url: string | null;
  microdata_count: number;
  rdfa_count: number;
  insecure_form_action_count: number;
  missing_sri_count: number;
  title_pixel_width: number;
  meta_pixel_width: number;
  ttfb_ms: number | null;
  cookies_count: number;
  cookies_insecure: number;
  cookies_no_httponly: number;
  cookies_no_samesite: number;
  http_protocol: string | null;
  query_string_length: number;
  render_blocking_count: number;
  keep_alive: number;
  analytics_trackers: string | null;
  form_input_count: number;
  form_input_unlabeled: number;
  images_lazy: number;
  headings: string | null;
  server_header: string | null;
  js_only_links_count: number;
  text_code_ratio: number | null;
  flesch_reading_ease: number | null;
  flesch_kincaid_grade: number | null;
  gunning_fog_index: number | null;
  sentence_count: number;
  complex_word_count: number;
  cors_allow_origin: string | null;
  cors_allow_credentials: number;
  cors_allow_methods: string | null;
  cors_allow_headers: string | null;
  images_responsive: number;
  picture_count: number;
  url_malformed: number;
  url_trap: string | null;
  og_type: string | null;
  og_url: string | null;
  og_site_name: string | null;
  og_locale: string | null;
  android_icon: string | null;
  manifest_json: string | null;
  manifest_theme_color: string | null;
  manifest_short_name: string | null;
  manifest_display: string | null;
  manifest_scope: string | null;
  manifest_icon_count: number;
  pdf_title: string | null;
  pdf_author: string | null;
  pdf_page_count: number | null;
  pdf_creation_date: string | null;
  pdf_producer: string | null;
  pdf_probe_status: number | null;
  landmark_main: number;
  skip_link_present: number;
  aria_invalid_roles: number;
  schema_duplicate_ids: number;
  schema_unknown_types: number;
  schema_missing_required: number;
  schema_missing_recommended: number;
  schema_findings: string | null;
  heading_order_violations: number;
  subresource_request_count: number;
  changed: number;
}

interface ImageRowDb {
  id: number;
  src: string;
  alt: string | null;
  width: number | null;
  height: number | null;
  is_internal: number;
  occurrences: number;
  byte_size: number | null;
}

/**
 * Where an image's byte size comes from. The post-crawl HEAD probe writes
 * `images.byte_size`; when it never ran but the image was crawled as its
 * own URL (Spider → Crawl → Images), that row's `content_length` is the
 * same number. `urls.url` is UNIQUE, so the join is an index lookup per
 * row. Both queries alias `images` as `i` so the join reads the same.
 */
const IMAGE_SIZE_JOIN_SQL = 'LEFT JOIN urls ui ON ui.url = i.src';
const IMAGE_BYTE_SIZE_SQL = 'COALESCE(i.byte_size, ui.content_length)';

/**
 * SQL expression behind each Images-tab sort key, for the per-usage
 * query (`images i` + `image_usages iu` + page `u`) and the legacy
 * single-table one. Every column is table-qualified on purpose: `alt`
 * exists on both `images` and `image_usages`, and a bare name inside the
 * `IS NULL` wrapper below resolves against the tables (ambiguous), not
 * the SELECT alias.
 */
const IMAGE_SORT_SQL: Record<ImagesSortKey, { usage: string; legacy: string }> = {
  src: { usage: 'i.src', legacy: 'i.src' },
  alt: { usage: 'iu.alt', legacy: 'i.alt' },
  width: { usage: 'i.width', legacy: 'i.width' },
  height: { usage: 'i.height', legacy: 'i.height' },
  byteSize: { usage: IMAGE_BYTE_SIZE_SQL, legacy: IMAGE_BYTE_SIZE_SQL },
  occurrences: { usage: 'i.occurrences', legacy: 'i.occurrences' },
  // Legacy rows have no page, so "by page" degrades to the default order.
  fromUrl: { usage: 'u.url', legacy: 'i.occurrences' },
};

/**
 * ORDER BY for `queryImages` / `iterateImages`. Nullable columns sort
 * their unknowns last in either direction — a "largest first" list that
 * opens with a page of unprobed images is useless — and the id tie-break
 * keeps pagination stable for equal values.
 */
function imageOrderBy(
  sortBy: ImagesSortKey | undefined,
  sortDir: 'asc' | 'desc' | undefined,
  legacy: boolean,
): string {
  const key: ImagesSortKey = sortBy && sortBy in IMAGE_SORT_SQL ? sortBy : 'occurrences';
  const dir = sortDir === 'asc' ? 'ASC' : 'DESC';
  const spec = IMAGE_SORT_SQL[key]!;
  const expr = legacy ? spec.legacy : spec.usage;
  const tie = legacy ? 'i.id' : 'i.id, iu.from_url_id';
  return `ORDER BY (${expr} IS NULL), ${expr} ${dir}, ${tie}`;
}

/**
 * Incremental update for the `crawl_queue` recovery checkpoint. The
 * crawler accumulates enqueues and completions between ticks and ships
 * only the difference, so the write cost tracks crawl throughput rather
 * than the size of the pending frontier.
 */
export interface QueueCheckpointPatch {
  /** Wipe the table first — used for the first tick of a run and to
   *  resynchronise after a failed write. */
  replaceAll?: boolean;
  added?: ReadonlyArray<{ url: string; depth: number }>;
  removed?: readonly string[];
}

export interface UpsertUrlInput {
  url: string;
  /**
   * The URL is on a host the crawl doesn't own (an external link fetched
   * by "Check External Links", or a redirect hop off-site). Only ever
   * raises the flag: a row already known as external stays external when
   * a caller leaves this out.
   */
  isExternal?: boolean;
  contentKind?: ContentKind;
  statusCode?: number | null;
  statusText?: string | null;
  indexability?: Indexability;
  indexabilityReason?: string | null;
  title?: string | null;
  metaDescription?: string | null;
  h1?: string | null;
  h1Count?: number;
  h2Count?: number;
  h3Count?: number;
  h4Count?: number;
  h5Count?: number;
  h6Count?: number;
  canonicalCount?: number;
  wordCount?: number | null;
  canonical?: string | null;
  canonicalResolved?: string | null;
  canonicalDistinctCount?: number;
  canonicalCrossDomain?: number;
  canonicalHttp?: string | null;
  metaRobots?: string | null;
  xRobotsTag?: string | null;
  contentType?: string | null;
  contentLength?: number | null;
  responseTimeMs?: number | null;
  depth: number;
  outlinks?: number;
  redirectTarget?: string | null;
  imagesCount?: number;
  imagesMissingAlt?: number;
  lang?: string | null;
  viewport?: string | null;
  ogTitle?: string | null;
  ogDescription?: string | null;
  ogImage?: string | null;
  /** `ogImage` resolved like `images.src` — what the size checks join on. */
  ogImageSrc?: string | null;
  twitterCard?: string | null;
  twitterTitle?: string | null;
  twitterDescription?: string | null;
  twitterImage?: string | null;
  twitterImageSrc?: string | null;
  metaKeywords?: string | null;
  metaAuthor?: string | null;
  metaGenerator?: string | null;
  themeColor?: string | null;
  hsts?: string | null;
  xFrameOptions?: string | null;
  xContentTypeOptions?: string | null;
  contentEncoding?: string | null;
  csp?: string | null;
  referrerPolicy?: string | null;
  permissionsPolicy?: string | null;
  /** JSON-stringified `{ term: count, ... }` or null. */
  customSearchHits?: string | null;
  metaRefresh?: string | null;
  metaRefreshUrl?: string | null;
  /** Literal target of a `window.location = "…"` statement in an inline script. */
  jsRedirectUrl?: string | null;
  charset?: string | null;
  schemaTypes?: string | null;
  schemaBlockCount?: number;
  schemaInvalidCount?: number;
  paginationNext?: string | null;
  paginationPrev?: string | null;
  /** JSON-stringified array of `HreflangEntry` objects, or null. */
  hreflangs?: string | null;
  hreflangCount?: number;
  /** JSON-stringified array of `VideoEntry` objects, or null. */
  videos?: string | null;
  amphtml?: string | null;
  /** Separate-URL mobile version from `<link rel="alternate" media=…>`. */
  mobileAlternate?: string | null;
  httpCharset?: string | null;
  metaCharset?: string | null;
  canonicalOutsideHead?: number;
  hreflangOutsideHead?: number;
  contentLang?: string | null;
  langMismatch?: number;
  soft404?: number;
  jsNoindex?: number;
  jsTitleChanged?: number;
  jsTitle?: string | null;
  minhash?: Uint8Array | null;
  ampPage?: boolean;
  /** JSON-stringified array of AMP validator error codes. */
  ampValidationErrors?: string | null;
  favicon?: string | null;
  mixedContentCount?: number;
  /** Active mixed content (blocked by browser) — script/iframe/object/embed/stylesheet over HTTP. */
  mixedContentActive?: number;
  /** Passive mixed content (warned but rendered) — img/video/audio/source over HTTP. */
  mixedContentPassive?: number;
  /** JSON-stringified custom-extraction results map. */
  extractionResults?: string | null;
  simhash?: string | null;
  contentHash?: string | null;
  titleCount?: number;
  imagesEmptyAlt?: number;
  emptyAnchorCount?: number;
  emptyHrefCount?: number;
  /** Per-page link-level counters over every `<a>` (not just the deduped
   *  link records): anchors > 100 chars, generic anchors, and
   *  `target=_blank` without noopener / noreferrer. */
  anchorTooLongCount?: number;
  genericAnchorCount?: number;
  targetBlankNoNoopenerCount?: number;
  appleTouchIcon?: string | null;
  manifestUrl?: string | null;
  feedUrl?: string | null;
  microdataCount?: number;
  rdfaCount?: number;
  insecureFormActionCount?: number;
  missingSriCount?: number;
  titlePixelWidth?: number;
  metaPixelWidth?: number;
  ttfbMs?: number | null;
  cookiesCount?: number;
  cookiesInsecure?: number;
  cookiesNoHttpOnly?: number;
  cookiesNoSameSite?: number;
  httpProtocol?: string | null;
  queryStringLength?: number;
  renderBlockingCount?: number;
  keepAlive?: boolean;
  /** JSON-stringified array of `{ name, id }` analytics tracker entries, or null. */
  analyticsTrackers?: string | null;
  formInputCount?: number;
  formInputUnlabeled?: number;
  imagesLazy?: number;
  imagesResponsive?: number;
  pictureCount?: number;
  /** 0/1 — set by the crawler via `isUrlMalformed(url)` from `@freecrawl/core/url-utils`. */
  urlMalformed?: number;
  urlTrap?: string | null;
  ogType?: string | null;
  ogUrl?: string | null;
  ogSiteName?: string | null;
  ogLocale?: string | null;
  androidIcon?: string | null;
  landmarkMain?: number;
  skipLinkPresent?: number;
  ariaInvalidRoles?: number;
  schemaDuplicateIds?: number;
  schemaUnknownTypes?: number;
  schemaMissingRequired?: number;
  schemaMissingRecommended?: number;
  /** JSON array of `SchemaFinding` — the detail behind the three schema counters. */
  schemaFindings?: string | null;
  /** Skipped-level heading events on this page (h1→h3 etc.). */
  headingOrderViolations?: number;
  /** Total subresource requests declared (img/script/stylesheet/iframe/video/audio). */
  subresourceRequestCount?: number;
  /** JSON-stringified outline array, or null. */
  headings?: string | null;
  /** Raw `Server` response header, or null when absent. */
  serverHeader?: string | null;
  /** Count of `<a>` tags that look clickable but aren't crawlable. */
  jsOnlyLinksCount?: number;
  /** Visible-text bytes / total HTML bytes as integer percent (0–100). */
  textCodeRatio?: number | null;
  /** Flesch Reading Ease (0–100, higher = easier). Null when too little prose. */
  fleschReadingEase?: number | null;
  /** Flesch–Kincaid US grade level. Null when too little prose. */
  fleschKincaidGrade?: number | null;
  /** Gunning Fog Index (years of formal education). Null when too little prose. */
  gunningFogIndex?: number | null;
  /** Sentence count over body text — used by all three readability formulas. */
  sentenceCount?: number;
  /** Complex word count (≥3 syllables, sans common suffixes/proper nouns). */
  complexWordCount?: number;
  /** Raw `Access-Control-Allow-Origin` response header (or null). */
  corsAllowOrigin?: string | null;
  /** -1 = header missing, 0 = `false`, 1 = `true`. */
  corsAllowCredentials?: number;
  /** Raw `Access-Control-Allow-Methods` response header (or null). */
  corsAllowMethods?: string | null;
  /** Raw `Access-Control-Allow-Headers` response header (or null), truncated to 1 KB. */
  corsAllowHeaders?: string | null;
}

/**
 * "Did this page actually move since the last time we fetched it?", as an
 * expression for the urls upsert's ON CONFLICT clause. `urls.x` is the
 * stored row, `excluded.x` the incoming one.
 *
 * Only fields a user would call a change are compared — response time,
 * depth and crawl timestamps drift on every fetch and would make the flag
 * meaningless. `IS NOT` (not `<>`) so NULL→value and value→NULL count as
 * changes instead of evaluating to NULL.
 *
 * A stored row with no `status_code` is a stub — a link target discovered
 * but never fetched, or the seed row written before the first request goes
 * out. There is no previous fetch to compare against, so it can never be
 * "changed"; this is also what keeps a first crawl from flagging every row.
 *
 * `content_hash` covers HTML body drift on its own (it hashes the
 * normalised token stream, so reformatting alone doesn't trip it). Assets
 * never get one, so they fall back to Content-Length.
 */
const CHANGED_FLAG_SQL = `CASE
      WHEN urls.status_code IS NULL THEN 0
      WHEN urls.status_code IS NOT excluded.status_code
        OR urls.content_hash IS NOT excluded.content_hash
        OR (urls.content_hash IS NULL AND excluded.content_hash IS NULL
            AND urls.content_length IS NOT excluded.content_length)
        OR urls.title IS NOT excluded.title
        OR urls.meta_description IS NOT excluded.meta_description
        OR urls.h1 IS NOT excluded.h1
        OR urls.word_count IS NOT excluded.word_count
        OR urls.canonical IS NOT excluded.canonical
        OR urls.meta_robots IS NOT excluded.meta_robots
        OR urls.x_robots_tag IS NOT excluded.x_robots_tag
        OR urls.indexability IS NOT excluded.indexability
        OR urls.redirect_target IS NOT excluded.redirect_target
        OR urls.content_type IS NOT excluded.content_type
        OR urls.outlinks IS NOT excluded.outlinks
        OR urls.images_count IS NOT excluded.images_count
        OR urls.hreflangs IS NOT excluded.hreflangs
        OR urls.schema_types IS NOT excluded.schema_types
      THEN 1
      ELSE 0
    END`;

const UPSERT_URL_SQL = `
  INSERT INTO urls (
    url, is_external, content_kind, status_code, status_text, indexability, indexability_reason,
    title, title_length, meta_description, meta_description_length,
    h1, h1_length, h1_count, h2_count, h3_count, h4_count, h5_count, h6_count,
    word_count, canonical, canonical_resolved, canonical_distinct_count,
    canonical_cross_domain, canonical_count, canonical_http, meta_robots, x_robots_tag,
    content_type, content_length, response_time_ms, depth, outlinks, redirect_target,
    images_count, images_missing_alt,
    lang, viewport, og_title, og_description, og_image, og_image_src,
    twitter_card, twitter_title, twitter_description, twitter_image, twitter_image_src,
    meta_keywords, meta_author, meta_generator, theme_color,
    hsts, x_frame_options, x_content_type_options, content_encoding,
    schema_types, schema_block_count, schema_invalid_count,
    pagination_next, pagination_prev, hreflangs, hreflang_count, videos,
    amphtml, favicon, mixed_content_count, mixed_content_active, mixed_content_passive,
    folder_depth, query_param_count,
    csp, referrer_policy, permissions_policy,
    custom_search_hits,
    meta_refresh, meta_refresh_url, js_redirect_url, charset,
    extraction_results,
    simhash, content_hash,
    title_count, images_empty_alt, empty_anchor_count, empty_href_count,
    anchor_too_long_count, generic_anchor_count, target_blank_no_noopener_count,
    apple_touch_icon, manifest_url, feed_url,
    microdata_count, rdfa_count, insecure_form_action_count, missing_sri_count,
    title_pixel_width, meta_pixel_width,
    ttfb_ms, cookies_count, cookies_insecure, cookies_no_httponly, cookies_no_samesite,
    http_protocol, query_string_length,
    render_blocking_count, keep_alive,
    analytics_trackers,
    form_input_count, form_input_unlabeled, images_lazy,
    headings,
    server_header,
    js_only_links_count, text_code_ratio,
    flesch_reading_ease, flesch_kincaid_grade, gunning_fog_index, sentence_count, complex_word_count,
    cors_allow_origin, cors_allow_credentials, cors_allow_methods, cors_allow_headers,
    images_responsive, picture_count,
    url_malformed, url_trap, og_type, og_url, og_site_name, og_locale, android_icon,
    landmark_main, skip_link_present, aria_invalid_roles,
    schema_duplicate_ids, schema_unknown_types, schema_missing_required,
    schema_missing_recommended, schema_findings,
    heading_order_violations, subresource_request_count,
    amp_page, amp_validation_errors, mobile_alternate,
    http_charset, meta_charset, canonical_outside_head, content_lang, lang_mismatch,
    soft_404, js_noindex, js_title_changed, js_title, minhash, hreflang_outside_head
  ) VALUES (
    :url, :is_external, :content_kind, :status_code, :status_text, :indexability, :indexability_reason,
    :title, :title_length, :meta_description, :meta_description_length,
    :h1, :h1_length, :h1_count, :h2_count, :h3_count, :h4_count, :h5_count, :h6_count,
    :word_count, :canonical, :canonical_resolved, :canonical_distinct_count,
    :canonical_cross_domain, :canonical_count, :canonical_http, :meta_robots, :x_robots_tag,
    :content_type, :content_length, :response_time_ms, :depth, :outlinks, :redirect_target,
    :images_count, :images_missing_alt,
    :lang, :viewport, :og_title, :og_description, :og_image, :og_image_src,
    :twitter_card, :twitter_title, :twitter_description, :twitter_image, :twitter_image_src,
    :meta_keywords, :meta_author, :meta_generator, :theme_color,
    :hsts, :x_frame_options, :x_content_type_options, :content_encoding,
    :schema_types, :schema_block_count, :schema_invalid_count,
    :pagination_next, :pagination_prev, :hreflangs, :hreflang_count, :videos,
    :amphtml, :favicon, :mixed_content_count, :mixed_content_active, :mixed_content_passive,
    :folder_depth, :query_param_count,
    :csp, :referrer_policy, :permissions_policy,
    :custom_search_hits,
    :meta_refresh, :meta_refresh_url, :js_redirect_url, :charset,
    :extraction_results,
    :simhash, :content_hash,
    :title_count, :images_empty_alt, :empty_anchor_count, :empty_href_count,
    :anchor_too_long_count, :generic_anchor_count, :target_blank_no_noopener_count,
    :apple_touch_icon, :manifest_url, :feed_url,
    :microdata_count, :rdfa_count, :insecure_form_action_count, :missing_sri_count,
    :title_pixel_width, :meta_pixel_width,
    :ttfb_ms, :cookies_count, :cookies_insecure, :cookies_no_httponly, :cookies_no_samesite,
    :http_protocol, :query_string_length,
    :render_blocking_count, :keep_alive,
    :analytics_trackers,
    :form_input_count, :form_input_unlabeled, :images_lazy,
    :headings,
    :server_header,
    :js_only_links_count, :text_code_ratio,
    :flesch_reading_ease, :flesch_kincaid_grade, :gunning_fog_index, :sentence_count, :complex_word_count,
    :cors_allow_origin, :cors_allow_credentials, :cors_allow_methods, :cors_allow_headers,
    :images_responsive, :picture_count,
    :url_malformed, :url_trap, :og_type, :og_url, :og_site_name, :og_locale, :android_icon,
    :landmark_main, :skip_link_present, :aria_invalid_roles,
    :schema_duplicate_ids, :schema_unknown_types, :schema_missing_required,
    :schema_missing_recommended, :schema_findings,
    :heading_order_violations, :subresource_request_count,
    :amp_page, :amp_validation_errors, :mobile_alternate,
    :http_charset, :meta_charset, :canonical_outside_head, :content_lang, :lang_mismatch,
    :soft_404, :js_noindex, :js_title_changed, :js_title, :minhash, :hreflang_outside_head
  )
  ON CONFLICT(url) DO UPDATE SET
    -- MAX, not a plain assignment: the external-link stub (inserted with 1)
    -- is updated by writers that don't say, and must not drop to internal.
    is_external = MAX(urls.is_external, excluded.is_external),
    content_kind = excluded.content_kind,
    status_code = excluded.status_code,
    status_text = excluded.status_text,
    indexability = excluded.indexability,
    indexability_reason = excluded.indexability_reason,
    title = excluded.title,
    title_length = excluded.title_length,
    meta_description = excluded.meta_description,
    meta_description_length = excluded.meta_description_length,
    h1 = excluded.h1,
    h1_length = excluded.h1_length,
    h1_count = excluded.h1_count,
    h2_count = excluded.h2_count,
    h3_count = excluded.h3_count,
    h4_count = excluded.h4_count,
    h5_count = excluded.h5_count,
    h6_count = excluded.h6_count,
    word_count = excluded.word_count,
    canonical = excluded.canonical,
    canonical_resolved = excluded.canonical_resolved,
    canonical_distinct_count = excluded.canonical_distinct_count,
    canonical_cross_domain = excluded.canonical_cross_domain,
    canonical_count = excluded.canonical_count,
    canonical_http = excluded.canonical_http,
    meta_robots = excluded.meta_robots,
    x_robots_tag = excluded.x_robots_tag,
    content_type = excluded.content_type,
    content_length = excluded.content_length,
    response_time_ms = excluded.response_time_ms,
    depth = excluded.depth,
    outlinks = excluded.outlinks,
    redirect_target = excluded.redirect_target,
    images_count = excluded.images_count,
    images_missing_alt = excluded.images_missing_alt,
    lang = excluded.lang,
    viewport = excluded.viewport,
    og_title = excluded.og_title,
    og_description = excluded.og_description,
    og_image = excluded.og_image,
    og_image_src = excluded.og_image_src,
    twitter_card = excluded.twitter_card,
    twitter_title = excluded.twitter_title,
    twitter_description = excluded.twitter_description,
    twitter_image = excluded.twitter_image,
    twitter_image_src = excluded.twitter_image_src,
    meta_keywords = excluded.meta_keywords,
    meta_author = excluded.meta_author,
    meta_generator = excluded.meta_generator,
    theme_color = excluded.theme_color,
    hsts = excluded.hsts,
    x_frame_options = excluded.x_frame_options,
    x_content_type_options = excluded.x_content_type_options,
    content_encoding = excluded.content_encoding,
    schema_types = excluded.schema_types,
    schema_block_count = excluded.schema_block_count,
    schema_invalid_count = excluded.schema_invalid_count,
    pagination_next = excluded.pagination_next,
    pagination_prev = excluded.pagination_prev,
    hreflangs = excluded.hreflangs,
    hreflang_count = excluded.hreflang_count,
    videos = excluded.videos,
    amphtml = excluded.amphtml,
    favicon = excluded.favicon,
    mixed_content_count = excluded.mixed_content_count,
    mixed_content_active = excluded.mixed_content_active,
    mixed_content_passive = excluded.mixed_content_passive,
    folder_depth = excluded.folder_depth,
    query_param_count = excluded.query_param_count,
    csp = excluded.csp,
    referrer_policy = excluded.referrer_policy,
    permissions_policy = excluded.permissions_policy,
    custom_search_hits = excluded.custom_search_hits,
    meta_refresh = excluded.meta_refresh,
    meta_refresh_url = excluded.meta_refresh_url,
    js_redirect_url = excluded.js_redirect_url,
    charset = excluded.charset,
    extraction_results = excluded.extraction_results,
    simhash = excluded.simhash,
    content_hash = excluded.content_hash,
    title_count = excluded.title_count,
    images_empty_alt = excluded.images_empty_alt,
    empty_anchor_count = excluded.empty_anchor_count,
    empty_href_count = excluded.empty_href_count,
    anchor_too_long_count = excluded.anchor_too_long_count,
    generic_anchor_count = excluded.generic_anchor_count,
    target_blank_no_noopener_count = excluded.target_blank_no_noopener_count,
    apple_touch_icon = excluded.apple_touch_icon,
    manifest_url = excluded.manifest_url,
    feed_url = excluded.feed_url,
    microdata_count = excluded.microdata_count,
    rdfa_count = excluded.rdfa_count,
    insecure_form_action_count = excluded.insecure_form_action_count,
    missing_sri_count = excluded.missing_sri_count,
    title_pixel_width = excluded.title_pixel_width,
    meta_pixel_width = excluded.meta_pixel_width,
    ttfb_ms = excluded.ttfb_ms,
    cookies_count = excluded.cookies_count,
    cookies_insecure = excluded.cookies_insecure,
    cookies_no_httponly = excluded.cookies_no_httponly,
    cookies_no_samesite = excluded.cookies_no_samesite,
    http_protocol = excluded.http_protocol,
    query_string_length = excluded.query_string_length,
    render_blocking_count = excluded.render_blocking_count,
    keep_alive = excluded.keep_alive,
    analytics_trackers = excluded.analytics_trackers,
    form_input_count = excluded.form_input_count,
    form_input_unlabeled = excluded.form_input_unlabeled,
    images_lazy = excluded.images_lazy,
    headings = excluded.headings,
    server_header = excluded.server_header,
    js_only_links_count = excluded.js_only_links_count,
    text_code_ratio = excluded.text_code_ratio,
    flesch_reading_ease = excluded.flesch_reading_ease,
    flesch_kincaid_grade = excluded.flesch_kincaid_grade,
    gunning_fog_index = excluded.gunning_fog_index,
    sentence_count = excluded.sentence_count,
    complex_word_count = excluded.complex_word_count,
    cors_allow_origin = excluded.cors_allow_origin,
    cors_allow_credentials = excluded.cors_allow_credentials,
    cors_allow_methods = excluded.cors_allow_methods,
    cors_allow_headers = excluded.cors_allow_headers,
    images_responsive = excluded.images_responsive,
    picture_count = excluded.picture_count,
    url_malformed = excluded.url_malformed,
    url_trap = excluded.url_trap,
    og_type = excluded.og_type,
    og_url = excluded.og_url,
    og_site_name = excluded.og_site_name,
    og_locale = excluded.og_locale,
    android_icon = excluded.android_icon,
    landmark_main = excluded.landmark_main,
    skip_link_present = excluded.skip_link_present,
    aria_invalid_roles = excluded.aria_invalid_roles,
    schema_duplicate_ids = excluded.schema_duplicate_ids,
    schema_unknown_types = excluded.schema_unknown_types,
    schema_missing_required = excluded.schema_missing_required,
    schema_missing_recommended = excluded.schema_missing_recommended,
    schema_findings = excluded.schema_findings,
    heading_order_violations = excluded.heading_order_violations,
    subresource_request_count = excluded.subresource_request_count,
    amp_page = excluded.amp_page,
    amp_validation_errors = excluded.amp_validation_errors,
    mobile_alternate = excluded.mobile_alternate,
    http_charset = excluded.http_charset,
    meta_charset = excluded.meta_charset,
    canonical_outside_head = excluded.canonical_outside_head,
    hreflang_outside_head = excluded.hreflang_outside_head,
    content_lang = excluded.content_lang,
    lang_mismatch = excluded.lang_mismatch,
    soft_404 = excluded.soft_404,
    js_noindex = excluded.js_noindex,
    js_title_changed = excluded.js_title_changed,
    js_title = excluded.js_title,
    minhash = excluded.minhash,
    changed = ${CHANGED_FLAG_SQL},
    crawled_at = CURRENT_TIMESTAMP
  RETURNING id
`;

/**
 * Truncate a UTF-8 string to at most `cap` bytes, rounding down at a
 * code-point boundary so the result is always valid UTF-8. `Buffer.slice`
 * can leave a partial sequence at the end (a continuation byte `10xxxxxx`
 * without its leader), which `.toString('utf8')` then renders as
 * `�`. We back up at most 3 bytes — the maximum continuation chain
 * length in 4-byte UTF-8 — until the next byte starts a new code point.
 */
function truncateUtf8(input: string, cap: number): string {
  if (cap <= 0) return '';
  const buf = Buffer.from(input, 'utf8');
  if (buf.length <= cap) return input;
  let end = cap;
  // Walk back past continuation bytes (10xxxxxx → 0x80..0xBF). The byte
  // we keep must NOT be a continuation byte; it's either ASCII (0xxxxxxx)
  // or a leader (11xxxxxx). If we're sitting on a continuation byte, the
  // previous leader's sequence is incomplete — drop the whole sequence.
  while (end > 0 && (buf[end] !== undefined) && (buf[end]! & 0xc0) === 0x80) {
    end--;
  }
  return buf.subarray(0, end).toString('utf8');
}

/**
 * Page bodies (`url_sources.body` / `rendered_body`) are stored compressed.
 * The working database of one 7,500-page crawl was 4.6 GB with 4.3 GB of
 * it raw HTML — about 60 GB at the 100k-URL target.
 *
 * Codec: zstd level 3 with a per-project *dictionary*. Pages of one site
 * share most of their markup (header, nav, footer, product cards), and a
 * per-row compressor cannot see that from inside a single page: plain
 * gzip / zstd got 4–6× on two real crawls. Seeding zstd with the first
 * ~1 MB of HTML the crawl stores lets every later page reference that
 * shared markup, which measured 30× on a template-heavy shop and 8.7× on a
 * blog, at ~2.5 ms per page. The dictionary is written once, into
 * `body_dictionary`, and never changes: every reader (the main process,
 * the reader workers, the CLI) decodes with the same bytes, and a row
 * compressed before the dictionary existed is a plain frame that decodes
 * with or without it.
 *
 * The per-row approach matters for the saved `.seoproject` too: the
 * archive brotli-compresses the SQLite file as a whole, and already
 * compressed rows do not shrink again. With gzip rows a 45 MB project
 * became 577 MB on disk; the dictionary recovers most of that.
 *
 * Rows written before compression landed are plain TEXT and rows from
 * the gzip interim are gzip BLOBs; `unpack` reads all three by signature,
 * so no migration touches existing data. `body_length` keeps the
 * uncompressed size. On a Node.js without zstd (before 22.15) bodies fall
 * back to gzip, and the CLI reports a clear error if it meets a zstd row.
 */
const ZSTD_LEVEL = 3;
/** Dictionary size cap — matches zstd's level-3 window, so nothing past it would be reachable anyway. */
const BODY_DICT_CAP = 1_048_576;
/** Stop seeding after this many pages even when the cap is not reached (small-page sites). */
const BODY_DICT_SEED_PAGES = 16;

type ZstdOpts = zlib.ZstdOptions & { dictionary?: Buffer };

/**
 * zstd entry points, or null when this Node.js predates them. `dictionaries`
 * is probed at load: a runtime that accepts the option but ignores it would
 * write plain frames (harmless) — and must not be *told* it used one.
 */
const zstd = ((): {
  compress: (buf: Buffer, opts?: ZstdOpts) => Buffer;
  decompress: (buf: Uint8Array, opts?: ZstdOpts) => Buffer;
  dictionaries: boolean;
} | null => {
  const z = zlib as Partial<typeof zlib>;
  if (typeof z.zstdCompressSync !== 'function' || typeof z.zstdDecompressSync !== 'function') {
    return null;
  }
  const compress = z.zstdCompressSync;
  const decompress = z.zstdDecompressSync;
  // Incompressible pseudo-random bytes: with the dictionary honoured the
  // frame is a few bytes of back-reference, without it ~4 KB.
  const probe = Buffer.alloc(4096);
  let x = 0x2545f491;
  for (let i = 0; i < probe.length; i++) {
    x = (Math.imul(x, 1103515245) + 12345) >>> 0;
    probe[i] = x >>> 24;
  }
  let dictionaries = false;
  try {
    const withDict = compress(probe, { dictionary: probe });
    dictionaries =
      withDict.length < probe.length / 4 &&
      decompress(withDict, { dictionary: probe }).equals(probe);
  } catch {
    dictionaries = false;
  }
  return { compress, decompress, dictionaries };
})();

function isZstdFrame(b: Uint8Array): boolean {
  return b.length >= 4 && b[0] === 0x28 && b[1] === 0xb5 && b[2] === 0x2f && b[3] === 0xfd;
}

/** Compresses and decompresses stored page bodies; one per connection. */
class BodyCodec {
  /** undefined = not looked up yet; null = the project has no dictionary (yet). */
  private dict: Buffer | null | undefined = undefined;
  private seed: Buffer[] = [];
  private seedBytes = 0;

  constructor(private readonly db: DatabaseSync) {}

  pack(body: string): Uint8Array {
    const buf = Buffer.from(body, 'utf8');
    if (!zstd) return zlib.gzipSync(buf, { level: 4 });
    const opts: ZstdOpts = { params: { [zlib.constants.ZSTD_c_compressionLevel]: ZSTD_LEVEL } };
    const dict = this.dictForWrite(buf);
    if (dict) opts.dictionary = dict;
    return zstd.compress(buf, opts);
  }

  /** Inverse of `pack`; also accepts gzip rows of the interim build and the plain TEXT of older projects. */
  unpack(stored: unknown): string | null {
    if (stored === null || stored === undefined) return null;
    if (typeof stored === 'string') return stored;
    if (!(stored instanceof Uint8Array)) return String(stored);
    if (stored.length === 0) return '';
    if (stored[0] === 0x1f && stored[1] === 0x8b) return zlib.gunzipSync(stored).toString('utf8');
    if (isZstdFrame(stored)) {
      if (!zstd) {
        throw new Error(
          'This project stores page HTML with zstd, which needs Node.js 22.15 or newer to read.',
        );
      }
      // A null cache is re-checked: the writer may have created the
      // dictionary after this connection first looked.
      const dict = this.dict ?? this.load();
      try {
        return zstd.decompress(stored, dict ? { dictionary: dict } : undefined).toString('utf8');
      } catch (err) {
        throw new Error(
          `Could not decompress a stored page body: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    return Buffer.from(stored.buffer, stored.byteOffset, stored.byteLength).toString('utf8');
  }

  private load(): Buffer | null {
    try {
      const row = this.db.prepare('SELECT dict FROM body_dictionary WHERE id = 1').get() as
        | { dict: Uint8Array }
        | undefined;
      this.dict = row ? Buffer.from(row.dict) : null;
    } catch {
      // Read-only connection to a project that predates the table.
      this.dict = null;
    }
    return this.dict;
  }

  /**
   * The project's dictionary, creating it from the first pages stored when
   * there is none yet. Two writers can race here (main process + db-writer
   * worker); `INSERT OR IGNORE` plus a reload means both end up using the
   * row that won.
   */
  private dictForWrite(buf: Buffer): Buffer | null {
    if (!zstd?.dictionaries) return null;
    const current = this.dict === undefined ? this.load() : this.dict;
    if (current) return current;
    const room = BODY_DICT_CAP - this.seedBytes;
    if (room > 0) {
      const part = buf.subarray(0, room);
      this.seed.push(Buffer.from(part));
      this.seedBytes += part.length;
    }
    if (this.seedBytes < BODY_DICT_CAP && this.seed.length < BODY_DICT_SEED_PAGES) return null;
    const dict = Buffer.concat(this.seed);
    this.seed = [];
    try {
      this.db.prepare('INSERT OR IGNORE INTO body_dictionary (id, dict) VALUES (1, ?)').run(dict);
    } catch {
      return null;
    }
    return this.load();
  }
}

/**
 * Length in characters (code points), not UTF-16 units: `'🚀'.length` is 2,
 * and the title / meta description limits are about what a person reads.
 * One crawl had 12 titles wrongly "Over 60" and 163 descriptions wrongly
 * "Over 160" because every emoji counted twice.
 */
function charLength(text: string): number {
  return Array.from(text).length;
}

/**
 * SQL predicate (against the `images` table) matching images whose
 * non-empty alt text is shared by ≥2 distinct images. The `images` table
 * is deduped by `src`, so a self-join via `GROUP BY alt HAVING COUNT(*) > 1`
 * yields alt texts reused across different image files — non-descriptive /
 * templated alt. Shared by the overview count, `queryImages`, and the CSV
 * export so all three agree on what "duplicate alt" means.
 */
// Variants (srcset / <picture> candidates) share their slot's alt by
// design and are left out on both sides.
const DUPLICATE_ALT_PREDICATE = `is_variant = 0 AND alt IS NOT NULL AND alt != '' AND alt IN (
  SELECT alt FROM images WHERE is_variant = 0 AND alt IS NOT NULL AND alt != ''
   GROUP BY alt HAVING COUNT(*) > 1
)`;

/**
 * The Images size filter: any given number (0 included) means "known size
 * of at least this many bytes", so `0` lists the measured rows only. The
 * UI sends `undefined` for an empty box. `minByteSize: 0` used to apply no
 * filter at all and still count the unknown sizes.
 */
function minByteFilter(raw: number | undefined): number | null {
  return typeof raw === 'number' && Number.isFinite(raw) ? Math.max(0, Math.floor(raw)) : null;
}

// Per-usage duplicate-alt: a usage whose alt text is also carried by a
// DIFFERENT image somewhere on the site. Operates on `image_usages.alt` to
// match the per-usage Images view. `COUNT(DISTINCT image_id)`, not
// `COUNT(*)`: the same logo on 1,263 pages is one image with one alt, not
// 1,263 duplicates — counting usages listed every page's header image and
// made the sidebar (2 images) and the grid (1,263 rows) disagree.
const USAGE_DUPLICATE_ALT_PREDICATE = `iu.is_variant = 0 AND iu.alt IS NOT NULL AND iu.alt != '' AND iu.alt IN (
  SELECT alt FROM image_usages WHERE is_variant = 0 AND alt IS NOT NULL AND alt != ''
   GROUP BY alt HAVING COUNT(DISTINCT image_id) > 1
)`;

// Missing / empty alt are computed from PER-USAGE truth (`image_usages.alt`):
// the Images tab, its sidebar counters and the CSV export are all per-usage
// (one row per image+page), so `images.alt` — a lossy first-non-null-wins
// dedup across the whole site — is never consulted for alt correctness. See
// `queryImages`, `iterateImages`, and the `imageMissingAlt`/`imageEmptyAlt`
// counters. Legacy projects with no `image_usages` rows fall back to the
// distinct-image `images.alt` inline in those sites.

/**
 * Scope shared by every issue counter: only crawled internal HTML pages
 * are eligible. Kept module-level because `runOverviewBatch` splits the
 * counters on this exact prefix to hoist it into a `WHERE` — if the two
 * spellings ever drifted, the split would silently stop matching and
 * every scoped counter would fall back to the slow path.
 */
const INTERNAL_HTML_SCOPE = "is_external = 0 AND content_kind = 'html'";

/**
 * `host_certs hc` row of a host that still accepts TLS 1.0 / 1.1. The main
 * probe handshake never goes below TLS 1.2 (the Node / Electron floor), so
 * the answer comes from the second, TLS-1.1-capped handshake
 * (`legacy_protocol`). Shared by the counter and the list filter.
 */
const SSL_PROTOCOL_OLD_PREDICATE = `(hc.legacy_protocol IN ('TLSv1', 'TLSv1.1')
  OR hc.protocol IN ('TLSv1', 'TLSv1.1'))`;

/**
 * Scope for on-page-element "missing" checks that only make sense on a real
 * fetched page body (title / meta / h1 / lang / viewport / OG / Twitter /
 * security headers / structured data). Redirects (3xx) and error responses
 * (4xx/5xx) carry none of these by nature, so counting them as "missing"
 * produces false positives on redirect rows — the fix for redirect false
 * errors. Kept as `INTERNAL_HTML_SCOPE + status gate` so `runOverviewBatch`
 * still recognises the shared prefix and hoists it (the extra status
 * predicate rides along in the per-clause remainder).
 */
const INDEXABLE_HTML_SCOPE =
  INTERNAL_HTML_SCOPE + ' AND status_code >= 200 AND status_code < 300';

/**
 * The canonical value to *compare* with — resolved to an absolute URL at
 * crawl time (migration 85), falling back to the raw href for rows crawled
 * before that column existed.
 *
 * `urls.canonical` deliberately keeps the href exactly as the page authored
 * it (the "Canonical Not Absolute" filter and the detail panel both want the
 * literal value), but a relative `href="/x/"` never equals an absolute
 * `urls.url`. Comparing raw made a correctly self-canonicalising page report
 * as canonicalised away, and made every canonical→target join match nothing.
 *
 * Use this anywhere a canonical is matched against `url`, `canonical_http`,
 * or another row's canonical. Use bare `canonical` only to test whether the
 * page declared one at all, or to inspect its literal form.
 */
/**
 * "The URL contains an uppercase letter" — excluding percent-escapes.
 *
 * `normalizeUrl` uppercases escape hex digits per RFC 3986 §6.2.2.1, so the
 * stored form of a perfectly lowercase Turkish slug is
 * `/%C3%BCr%C3%BCnler/kad%C4%B1n-ayakkab%C4%B1`. A plain `GLOB '*[A-Z]*'`
 * matched those escapes and flagged every non-ASCII URL on the site — so on
 * a Turkish, German or Japanese site the "URL Uppercase" issue fired on
 * essentially every page while none of them contain an uppercase letter.
 *
 * SQLite has no percent-decode and GLOB has no lookbehind, so GLOB settles
 * what it can and hands the rest to `fc_url_has_upper` (registered on every
 * ProjectDb connection):
 *   - no `%` in the URL → `[A-Z]` anywhere is exactly right;
 *   - a G-Z letter can never be a hex digit → uppercase for sure;
 *   - only A-F letters next to escapes (`/Kategori-ABC/%C3%BC`, a mixed-case
 *     Turkish slug) → the function strips the escapes and looks again.
 * Earlier versions stopped at G-Z and missed that last case.
 */
const URL_HAS_UPPERCASE = `(CASE WHEN url GLOB '*[%]*'
  THEN url GLOB '*[G-Z]*' OR (url GLOB '*[A-F]*' AND fc_url_has_upper(url))
  ELSE url GLOB '*[A-Z]*' END)`;

/** SQL `fc_url_has_upper(url)`: an uppercase ASCII letter outside every `%XX` escape. */
function urlHasUppercaseOutsideEscapes(url: unknown): number {
  if (typeof url !== 'string') return 0;
  return /[A-Z]/.test(url.replace(/%[0-9A-Fa-f]{2}/g, '')) ? 1 : 0;
}

// "URL contains a non-ASCII character." `normalizeUrl` percent-encodes the
// path and punycodes the host, so the stored `url` is always pure ASCII —
// the old `LENGTH(CAST(url AS BLOB)) != LENGTH(url)` byte-vs-char test could
// therefore never fire. A percent-escaped non-ASCII byte is `%` followed by
// a hex pair whose first nibble is 8–F (byte >= 0x80: UTF-8 lead/continuation
// bytes), which never occurs for percent-encoded ASCII. That is exactly the
// signal we want.
const URL_HAS_NON_ASCII = "url GLOB '*%[89ABCDEFabcdef][0-9A-Fa-f]*'";

const CANONICAL_CMP = "COALESCE(NULLIF(canonical_resolved, ''), canonical)";
/** Same value, qualified — for use inside a correlated subquery. */
const CANONICAL_CMP_Q =
  "COALESCE(NULLIF(urls.canonical_resolved, ''), urls.canonical)";

/**
 * One post-crawl probe result, addressed to the setter that stores it.
 * The crawler buffers these and ships them through `applyProbeWrites`.
 */
/** A page as the mobile-parity probe sees it before re-fetching. */
export interface MobileParitySource {
  url: string;
  status_code: number | null;
  title: string | null;
  h1: string | null;
  meta_description: string | null;
  canonical: string | null;
  meta_robots: string | null;
  word_count: number | null;
  outlinks: number;
}

/** One link edge as the bulk "Links" CSVs write it. */
export interface LinkExportRow {
  from_url: string;
  to_url: string;
  to_status: number | null;
  anchor: string | null;
  rel: string | null;
  type: string | null;
  target: string | null;
  alt_text: string | null;
  link_position: string | null;
  link_path: string | null;
  link_origin: string | null;
}

/** One `uncrawlable_links` row joined to its page, for the bulk export. */
export interface UncrawlableLinkExportRow {
  from_url: string;
  to_url: string | null;
  to_status: number | null;
  code: string;
  kind: string;
  element: string;
  anchor: string | null;
  link_position: string | null;
  link_path: string | null;
  is_internal: number;
}

export type ProbeWrite =
  | { method: 'setImageSize'; args: Parameters<ProjectDb['setImageSize']> }
  | {
      method: 'setSocialImageDimsForReferrers';
      args: Parameters<ProjectDb['setSocialImageDimsForReferrers']>;
    }
  | { method: 'setHostCert'; args: Parameters<ProjectDb['setHostCert']> }
  | {
      method: 'setManifestForReferrers';
      args: Parameters<ProjectDb['setManifestForReferrers']>;
    }
  | { method: 'setPdfMetadata'; args: Parameters<ProjectDb['setPdfMetadata']> }
  | { method: 'setMobileParity'; args: Parameters<ProjectDb['setMobileParity']> };

/**
 * Link-target predicate (alias `t`) of the Broken Links report: a 4xx/5xx
 * answer, or a probe that got none (timeout, refused connection, DNS) —
 * stored with a NULL status and `non-indexable:no-response`. Unprobed
 * external stubs also have a NULL status but keep their placeholder
 * indexability, so they are not reported.
 */
const BROKEN_TARGET_SQL = `((t.status_code >= 400 AND t.status_code < 600)
    OR t.indexability = 'non-indexable:no-response')`;

/** Row count below which `optimize()` leaves a table's statistics alone. */
const ANALYZE_MIN_ROWS = 1000;

/** `analyze()` commits once a transaction has held the write lock this long. */
const ANALYZE_LOCK_MS = 25;

/** Block this thread. Workers only: on the main thread it would freeze the UI. */
function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

export class ProjectDb {
  /** Parse cache for `getDisabledIssues()` — keyed by the raw meta string. */
  private disabledIssuesRaw: string | null = null;
  private disabledIssuesSet: ReadonlySet<UrlCategory> | null = null;
  private readonly db: DatabaseSync;
  private readonly bodies: BodyCodec;
  /** Read-only connections can't write `sqlite_stat1`; see `optimize()`. */
  private readonly readOnly: boolean;
  private readonly stmtUpsertUrl: StatementSync;
  private readonly stmtGetUrlId: StatementSync;
  private readonly stmtInsertLink: StatementSync;
  private readonly stmtInsertExternalStub: StatementSync;
  /**
   * Re-entrancy counter for `runInTransaction`. > 0 means a transaction
   * is already open on this connection — nested calls flatten into the
   * outer one rather than failing on SQLite's "no nested BEGIN" rule.
   */
  private txDepth = 0;

  /**
   * Opens (or creates) the project SQLite file.
   *
   *   `readOnly` — defaults to false (the writer/owner connection used
   *   by the main process and CLI). When true, the database is opened
   *   in shared read-only mode, migrations are skipped (the writer
   *   already ran them), and write-only PRAGMAs (`wal_autocheckpoint`)
   *   are not set. This is the path used by the worker-thread reader
   *   pool — multiple read-only connections can attach to the same WAL
   *   file and observe writes committed by the main connection.
   *
   *   Cache is set tighter on read-only connections (32 MB vs 128 MB)
   *   so the two SQLite connections don't double-allocate RAM.
   *
   *   `onMigrationProgress` — called while pending migrations run (see
   *   `upgradeProjectFile`, which the desktop app runs on a worker).
   */
  constructor(
    filePath: string,
    opts: { readOnly?: boolean; onMigrationProgress?: (p: MigrationProgress) => void } = {},
  ) {
    const readOnly = opts.readOnly === true;
    this.readOnly = readOnly;
    // node:sqlite's `DatabaseSync` constructor type-asserts the second
    // argument as an object — passing `undefined` throws
    // `TypeError: The "options" argument must be an object`. Use the
    // single-arg form for the default writer path, and pass an explicit
    // options object only when we actually need read-only mode.
    this.db = readOnly
      ? new DatabaseSync(filePath, { readOnly: true })
      : new DatabaseSync(filePath);
    this.bodies = new BodyCodec(this.db);
    // Per connection, so the reader and writer workers' own ProjectDb
    // instances can run every category SQL too (see URL_HAS_UPPERCASE).
    this.db.function(
      'fc_url_has_upper',
      { deterministic: true },
      urlHasUppercaseOutsideEscapes,
    );
    // URL search by the readable form (`urlMatchSql`), same reason.
    this.db.function(READABLE_URL_FN, { deterministic: true }, readableUrl as (u: unknown) => string);
    if (!readOnly) {
      this.db.exec('PRAGMA journal_mode = WAL');
      this.db.exec('PRAGMA synchronous = NORMAL');
      this.db.exec('PRAGMA foreign_keys = ON');
    }
    // Two writer connections coexist on the same DB file in the desktop
    // app: the main-process ProjectDb (used for sitemap ingest, post-
    // crawl recomputes, the user-initiated mutations like deleteUrl)
    // AND the db-writer worker thread (used for the per-URL hot path).
    // SQLite serialises writes at the file level, so without
    // `busy_timeout` whichever connection is "second" through the door
    // gets SQLITE_BUSY thrown the instant the other one is mid-
    // transaction — we saw this when the user clicked Start twice in
    // quick succession ("Sitemap discovery skipped: database is
    // locked"). 10 s is well over the worst-case writer hold time
    // (post-crawl materialise-issues yielding transactions are <500 ms
    // each) and adds zero overhead when there is no contention.
    if (!readOnly) {
      this.db.exec('PRAGMA busy_timeout = 10000');
    } else {
      // Even read-only connections benefit during a checkpoint storm.
      this.db.exec('PRAGMA busy_timeout = 5000');
    }
    this.db.exec('PRAGMA temp_store = MEMORY');
    this.db.exec(`PRAGMA cache_size = ${readOnly ? -32768 : -131072}`);
    // 30GB virtual address window for mmap-backed reads; OS only pages in
    // what's touched, so there's no actual memory commit here.
    this.db.exec('PRAGMA mmap_size = 30000000000');
    if (!readOnly) {
      this.db.exec('PRAGMA page_size = 4096');
      this.db.exec('PRAGMA wal_autocheckpoint = 2000');
      runMigrations(this.db, opts.onMigrationProgress);
      // Projects written before this existed carry no `sqlite_stat1` at
      // all, and a crawl that starts on an empty DB would otherwise plan
      // every query as if the tables were still empty. See `optimize()`
      // for what that costs. Only the pragma here, not `optimize()`: this
      // constructor also runs on the desktop's main thread, and a full
      // ANALYZE of a large project belongs on a worker.
      this.pragmaOptimize();
    }

    if (readOnly) {
      // Read-only mode: the prepare-statement-on-construct pattern below
      // would fail because the SQL contains writes (UPSERT/INSERT). They
      // are not used on a read-only connection; assign placeholder casts
      // so the typings are satisfied. Any accidental write call would
      // throw at run time with a clear "attempt to write a readonly
      // database" message — easier to debug than a silent no-op.
      const noopStmt = this.db.prepare('SELECT 1') as unknown as StatementSync;
      this.stmtUpsertUrl = noopStmt;
      this.stmtGetUrlId = this.db.prepare('SELECT id FROM urls WHERE url = ?');
      this.stmtInsertLink = noopStmt;
      this.stmtInsertExternalStub = noopStmt;
      return;
    }

    this.stmtUpsertUrl = this.db.prepare(UPSERT_URL_SQL);
    this.stmtGetUrlId = this.db.prepare('SELECT id FROM urls WHERE url = ?');
    this.stmtInsertLink = this.db.prepare(
      'INSERT INTO links (from_url_id, to_url, anchor, rel, is_internal) VALUES (?, ?, ?, ?, ?)',
    );
    this.stmtInsertExternalStub = this.db.prepare(
      `INSERT INTO urls (url, content_kind, depth, is_external, indexability)
       VALUES (?, 'other', ?, 1, 'indexable')
       ON CONFLICT(url) DO NOTHING`,
    );
  }

  close(): void {
    this.db.close();
  }

  reset(): void {
    // Foreign-key enforcement is suspended for the wipe. It is the single
    // dominant cost here — measured on a 6.6K-URL / 820K-link project,
    // Clear runs in 17.3 s with FKs on and 0.31 s with them off. Every
    // table in an FK relationship is emptied in the same transaction, so
    // there is no constraint left to violate when it commits; paying for
    // per-row parent/child checks on the way to an empty database buys
    // nothing.
    //
    // A previous revision blamed per-statement fsync and wrapped the
    // deletes in a transaction to amortise it, accepting the loss of
    // SQLite's truncate optimisation as the price. That reasoning was
    // chasing the wrong variable: with FKs off, autocommit (318 ms) and
    // transaction (311 ms) are indistinguishable. The transaction is kept
    // anyway — it costs nothing and makes Clear atomic, so an interrupted
    // wipe can't leave a half-cleared project behind.
    //
    // `PRAGMA foreign_keys` is a no-op inside a transaction, so it has to
    // be toggled outside one; the restore is in a `finally` so a failed
    // wipe can't leave this connection without FK enforcement. Only the
    // writer connection is affected (Clear is dispatched to the writer
    // worker), and the crawler is already stopped by the time it runs.
    //
    // This depends on `reset()` being entered with `txDepth === 0`. Every
    // caller is top-level today. If one is ever wrapped in
    // `runInTransaction`, the pragma below silently does nothing and Clear
    // quietly returns to its 17 s behaviour — still correct, just slow
    // again, which is exactly the kind of regression that is expensive to
    // rediscover. Dropping FK enforcement stays safe only because every
    // table carrying a foreign key (links, uncrawlable_links, headers,
    // image_usages, url_sources) is deleted explicitly below, so nothing
    // relies on ON DELETE CASCADE to be reached.
    //
    // `host_certs` is included so a Clear after a TLS-probe pass
    // doesn't leave stale certificate rows that the next crawl
    // would skip re-probing for (the unprobedHttpsHosts() filter
    // excludes hosts with an existing row).
    this.db.exec('PRAGMA foreign_keys = OFF');
    try {
      this.runInTransaction(() => {
        this.db.exec(
          `DELETE FROM image_usages;
         DELETE FROM images;
         DELETE FROM resource_usages;
         DELETE FROM resources;
         DELETE FROM links;
         DELETE FROM uncrawlable_links;
         DELETE FROM headers;
         DELETE FROM url_sources;
         DELETE FROM sitemap_urls;
         DELETE FROM urls;
         DELETE FROM project_meta;
         DELETE FROM urls_issues;
         DELETE FROM crawl_queue;
         DELETE FROM host_certs;
         DELETE FROM pagespeed_results;
         DELETE FROM crux_results;
         DELETE FROM spelling_results;
         DELETE FROM gsc_results;
         DELETE FROM ga4_results;
         DELETE FROM metrica_results;
         DELETE FROM ai_results;
         DELETE FROM seo_results;
         DELETE FROM gsc_inspection_results;`,
        );
        // Log Analyzer aggregates live in this project too. Left out of
        // the wipe they survived every cold start and Clear inside the
        // disk-mode scratch project, so a brand-new "Untitled project"
        // opened the analyzer onto whatever access log an earlier
        // session had imported — with nothing on screen to say so.
        this.clearLogData();
      });
    } finally {
      this.db.exec('PRAGMA foreign_keys = ON');
    }
    // Shrinks the WAL, which the wipe above has just filled. The database
    // file keeps its size: SQLite holds the freed pages for reuse, so this
    // file stays as large as the largest crawl it held. No VACUUM here,
    // because the crawler calls reset() on the main thread at the start of
    // a crawl, and a VACUUM there would copy whatever survives the wipe
    // (the Auto Compare snapshot can be large). Files are made compact
    // elsewhere: the scratch project at launch, on a worker (see
    // `upgradeProjectFile`'s `compact`), and a saved project by
    // `VACUUM INTO` when it is saved.
    try {
      this.db.exec(`PRAGMA wal_checkpoint(TRUNCATE);`);
    } catch {
      /* non-fatal — WAL checkpoint can fail if a reader is mid-query */
    }
  }

  /**
   * GDPR-aligned per-domain wipe. Removes every URL row whose host
   * (case-insensitive) matches `domain`, plus every dependent record
   * keyed off those URLs (`links`, `headers`, `url_sources`,
   * `urls_issues`, `image_usages` rows pointing at images that are now
   * orphaned). Used by Settings → "Delete Domain Data" so a user can
   * comply with a data-removal request without nuking the whole crawl.
   *
   * Domain match is exact-host (`example.com` matches `example.com` but
   * not `sub.example.com`). For "all subdomains too" the caller can
   * issue multiple deletes; we don't infer wildcard semantics here to
   * avoid surprising over-broad wipes.
   *
   * Wrapped in `runInTransaction` so the wipe is atomic: either every
   * dependent row goes away or nothing does.
   */
  deleteByDomain(domain: string): { urlsDeleted: number; linksDeleted: number } {
    const target = domain.trim().toLowerCase();
    if (!target) return { urlsDeleted: 0, linksDeleted: 0 };
    // Foreign-key enforcement is suspended for the wipe, mirroring reset().
    // A FreeCrawl project is usually one crawled site, so "Delete Domain
    // Data" for that domain touches the same tables at the same magnitude
    // reset() does (reset measured 17.3 s → 0.31 s with FKs off on a
    // 6.6K-URL / 820K-link project), and the per-row parent/child checks on
    // the `urls`/`images` deletes are the dominant cost.
    //
    // Safe under the same invariant as reset(): every table carrying a
    // foreign key to a deleted row is emptied of those rows in the *same*
    // transaction before the parent is deleted — links / uncrawlable_links /
    // headers / url_sources / image_usages are cleared for the target
    // url_ids below (the only tables with an FK to `urls`), and orphan `images` are
    // removed with a `NOT IN image_usages` guard (the only FK to `images`).
    // Nothing relies on ON DELETE CASCADE being reached, so dropping the
    // check cannot leave a dangling child. The url-keyed audit tables have
    // no FK at all and are wiped by host match regardless.
    //
    // `PRAGMA foreign_keys` is a no-op inside a transaction, so it is
    // toggled outside one; the restore is in `finally`. Only applied at the
    // top level (`txDepth === 0`) — every caller is top-level today; were
    // this ever nested in an outer transaction the pragma would silently do
    // nothing and the delete would simply revert to its slower FK-on path,
    // still correct.
    const wasTopLevel = this.txDepth === 0;
    if (wasTopLevel) this.db.exec('PRAGMA foreign_keys = OFF');
    try {
      return this.runInTransaction(() => {
        // Snapshot the URL ids we'll delete so we can fan out into the
        // dependent tables before the parent rows vanish.
        const ids = (
          this.db
            .prepare(
              `SELECT id FROM urls
              WHERE LOWER(
                SUBSTR(
                  url,
                  INSTR(url, '://') + 3,
                  CASE
                    WHEN INSTR(SUBSTR(url, INSTR(url, '://') + 3), '/') > 0
                      THEN INSTR(SUBSTR(url, INSTR(url, '://') + 3), '/') - 1
                    ELSE LENGTH(url)
                  END
                )
              ) = ?`,
            )
            .all(target) as { id: number }[]
        ).map((r) => r.id);

        if (ids.length === 0) return { urlsDeleted: 0, linksDeleted: 0 };

        // SQLite parameter limit: chunk the IN-list at 500 ids per delete.
        const CHUNK = 500;
        let linksDeleted = 0;
        for (let i = 0; i < ids.length; i += CHUNK) {
          const slice = ids.slice(i, i + CHUNK);
          const placeholders = slice.map(() => '?').join(',');
          // Links can reference these urls as `from_url_id` (page → link
          // catalogue) or by url string in `to_url`. Wipe both directions.
          const linkRes = this.db
            .prepare(`DELETE FROM links WHERE from_url_id IN (${placeholders})`)
            .run(...slice);
          linksDeleted += Number(linkRes.changes);
          this.db
            .prepare(`DELETE FROM uncrawlable_links WHERE from_url_id IN (${placeholders})`)
            .run(...slice);
          this.db
            .prepare(`DELETE FROM headers WHERE url_id IN (${placeholders})`)
            .run(...slice);
          this.db
            .prepare(`DELETE FROM url_sources WHERE url_id IN (${placeholders})`)
            .run(...slice);
          this.db
            .prepare(`DELETE FROM image_usages WHERE from_url_id IN (${placeholders})`)
            .run(...slice);
          this.db
            .prepare(`DELETE FROM resource_usages WHERE from_url_id IN (${placeholders})`)
            .run(...slice);
          this.db
            .prepare(`DELETE FROM urls_issues WHERE url_id IN (${placeholders})`)
            .run(...slice);
        }

        // Wipe `to_url` references in `links` that pointed AT the deleted
        // URLs by host string. This is a separate pass because `to_url`
        // is a string column, not a foreign key.
        this.db
          .prepare(
            `DELETE FROM links
            WHERE LOWER(
              SUBSTR(
                to_url,
                INSTR(to_url, '://') + 3,
                CASE
                  WHEN INSTR(SUBSTR(to_url, INSTR(to_url, '://') + 3), '/') > 0
                    THEN INSTR(SUBSTR(to_url, INSTR(to_url, '://') + 3), '/') - 1
                  ELSE LENGTH(to_url)
                END
              )
            ) = ?`,
          )
          .run(target);

        // Finally the parent URL rows.
        let urlsDeleted = 0;
        for (let i = 0; i < ids.length; i += CHUNK) {
          const slice = ids.slice(i, i + CHUNK);
          const placeholders = slice.map(() => '?').join(',');
          const res = this.db
            .prepare(`DELETE FROM urls WHERE id IN (${placeholders})`)
            .run(...slice);
          urlsDeleted += Number(res.changes);
        }

        // Orphaned image rows (no remaining `image_usages` referencing
        // them) are cleaned in a follow-up sweep.
        this.db.exec(
          `DELETE FROM images
          WHERE id NOT IN (SELECT DISTINCT image_id FROM image_usages)`,
        );

        // The url-keyed audit tables (PageSpeed, CrUX, Search Console,
        // Analytics, AI, SEO) have no FK to `urls`, so wipe them by the same
        // host match — otherwise a GDPR delete leaves stale data that would
        // re-attach if the URL is re-crawled later. Driven off
        // `URL_KEYED_AUDIT_TABLES` so a newly-added audit table can never be
        // silently missed here.
        const hostMatchSql = (table: string): string =>
          `DELETE FROM ${table}
          WHERE LOWER(
            SUBSTR(
              url,
              INSTR(url, '://') + 3,
              CASE
                WHEN INSTR(SUBSTR(url, INSTR(url, '://') + 3), '/') > 0
                  THEN INSTR(SUBSTR(url, INSTR(url, '://') + 3), '/') - 1
                ELSE LENGTH(url)
              END
            )
          ) = ?`;
        for (const table of ProjectDb.URL_KEYED_AUDIT_TABLES) {
          this.db.prepare(hostMatchSql(table)).run(target);
        }

        return { urlsDeleted, linksDeleted };
      });
    } finally {
      if (wasTopLevel) this.db.exec('PRAGMA foreign_keys = ON');
    }
  }

  /**
   * Run a callback inside a single SQLite transaction. Drives the
   * crawler's write-coalescing pump: 50–100 individual upserts per
   * page (URL row + N links + N images + headers + cookies + extracted)
   * become a single fsync instead of N. On a 1000-URL crawl this is
   * 5–10× fewer disk transactions, which is the difference between
   * "smooth" and "kasma" on low-end SSDs and Windows Defender real-time
   * scan paths.
   *
   * Nested calls are flattened: the outer `BEGIN`/`COMMIT` owns the
   * transaction and inner invocations become no-ops. This lets existing
   * methods like `insertLinks` (which already wrap their own BEGIN)
   * compose freely with the new outer batch.
   *
   * On exception we attempt a `ROLLBACK`. Both the success-`COMMIT` and
   * the failure-`ROLLBACK` paths are wrapped in `tryReset` because
   * SQLite can auto-rollback on errors like `SQLITE_BUSY` (leaving the
   * connection in autocommit mode again) — in that case our follow-up
   * `ROLLBACK` would itself throw "no transaction is active". Either
   * outcome must reset `txDepth` to 0 or the next `runInTransaction`
   * call would fire `BEGIN` while SQLite still thinks a transaction
   * was open, producing the "cannot start a transaction within a
   * transaction" error reported by the user.
   */
  runInTransaction<T>(fn: () => T): T {
    if (this.txDepth > 0) {
      this.txDepth++;
      try {
        return fn();
      } finally {
        this.txDepth--;
      }
    }
    this.db.exec('BEGIN IMMEDIATE');
    this.txDepth = 1;
    try {
      const result = fn();
      try {
        this.db.exec('COMMIT');
      } finally {
        this.txDepth = 0;
      }
      return result;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        /* SQLite already auto-rolled back; ignore. */
      }
      this.txDepth = 0;
      throw err;
    }
  }

  /** True when the caller is already inside a `runInTransaction` frame. */
  isInTransaction(): boolean {
    return this.txDepth > 0;
  }

  /**
   * Refresh the query planner's table statistics (`PRAGMA optimize`).
   *
   * This is not a micro-optimisation. Nothing in the app ever ran
   * ANALYZE, so SQLite planned every query with no statistics at all,
   * and for correlated subqueries it guessed the join order wrong. The
   * worst case measured on a 200k-URL project: the sidebar's
   * "image over 100 KB" counter drove its subquery from `images`
   * (thousands of candidate rows probed per page) instead of from
   * `image_usages.from_url_id` (one or two). That single counter took
   * **16.3 s**; with statistics present it takes **134 ms**. Whole
   * classes of query in this file have the same shape, which is what
   * made the overview aggregate pin a reader thread for minutes at a
   * time on real crawls.
   *
   * Deliberately NOT bounded by `PRAGMA analysis_limit`. The usual
   * advice is to cap sampling at a few hundred rows per index to keep
   * ANALYZE cheap, and that was tried first — but approximate stats are
   * worse than no stats when they point the planner the wrong way. On a
   * 200k-URL project sampled at 400 rows/index, the "internal link to a
   * redirect" counter drove its subquery from `idx_urls_status` instead
   * of `idx_links_from` and did not finish inside 200 s; a full ANALYZE
   * on that same project takes **87 ms** and brings the counter back to
   * 158 ms. Index sampling is linear in table size, so the full pass
   * stays in the sub-second range even on much larger projects — far
   * too cheap to trade a plan cliff for.
   *
   * `PRAGMA optimize` alone is not enough: it re-analyses a table only
   * once it has grown about tenfold. A crawl's statistics were therefore
   * up to 10x behind its tables, and plans went wrong inside that gap —
   * on a 25k-URL project analysed at 7k, Broken Links scanned every link
   * (973 ms, 14 ms once analysed). So this re-analyses whenever a main
   * table has doubled or halved. Doubling keeps the total cost of all
   * passes proportional to the final size, however long the crawl runs,
   * and most calls on the periodic tick only compare row counts.
   *
   * No-op on read-only connections (writing `sqlite_stat1` needs write
   * access).
   */
  optimize(): void {
    if (this.readOnly) return;
    if (this.plannerStatsStale()) this.analyze();
    else this.pragmaOptimize();
  }

  private pragmaOptimize(): void {
    try {
      this.db.exec('PRAGMA optimize');
    } catch {
      /* statistics are an optimisation, never a correctness input */
    }
  }

  /**
   * True when `urls`, `links` or `image_usages` is at least twice, or at
   * most half, the size it had when it was last analysed. Reads the row
   * count every full index records as the first number of its
   * `sqlite_stat1` entry, from all of them: an `analyze()` that stopped
   * half-way leaves some indexes current and the rest old. Tables below
   * `ANALYZE_MIN_ROWS` are fast with any plan and never count as stale.
   */
  private plannerStatsStale(): boolean {
    try {
      const hasStats =
        this.db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'sqlite_stat1'").get() !==
        undefined;
      for (const table of ['urls', 'links', 'image_usages']) {
        const rows = (
          this.db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number }
        ).c;
        const analysed = hasStats
          ? (this.db
              .prepare(
                `SELECT COALESCE(MIN(n), 0) AS lo, COALESCE(MAX(n), 0) AS hi
                   FROM (SELECT COALESCE(CAST(st.stat AS INTEGER), 0) AS n
                           FROM pragma_index_list(?) il
                           LEFT JOIN sqlite_stat1 st ON st.idx = il.name
                          WHERE il.partial = 0)`,
              )
              .get(table) as { lo: number; hi: number })
          : { lo: 0, hi: 0 };
        if (Math.max(rows, analysed.hi) < ANALYZE_MIN_ROWS) continue;
        if (rows >= analysed.lo * 2 || rows * 2 <= analysed.hi) return true;
      }
    } catch {
      /* statistics are an optimisation, never a correctness input */
    }
    return false;
  }

  /**
   * One `ANALYZE` per index, which together write exactly what a plain
   * `ANALYZE` writes. Partial indexes come first: `plannerStatsStale`
   * cannot judge them, so they must never be what an interrupted pass
   * left out.
   *
   * `read` scans the same index without analysing it. It selects two
   * columns because SQLite answers a lone `COUNT(*)` from the smallest
   * index of the table, whatever `INDEXED BY` says.
   */
  private analyzeSteps(): { analyze: string; read: string }[] {
    const quote = (name: string): string => `"${name.replaceAll('"', '""')}"`;
    const tables = this.db
      .prepare(
        `SELECT name FROM sqlite_master
          WHERE type = 'table' AND substr(name, 1, 7) <> 'sqlite_'
            AND sql NOT LIKE 'CREATE VIRTUAL%'`,
      )
      .all() as { name: string }[];
    const indexes = this.db.prepare(
      `SELECT il.name AS name, il.partial AS partial, m.sql AS sql
         FROM pragma_index_list(?) il
         LEFT JOIN sqlite_master m ON m.type = 'index' AND m.name = il.name
        ORDER BY il.partial DESC, il.seq`,
    );
    return tables.flatMap((t) => {
      const own = indexes.all(t.name) as { name: string; partial: number; sql: string | null }[];
      const count = `SELECT COUNT(*), COUNT(*) FROM ${quote(t.name)}`;
      if (own.length === 0) return [{ analyze: `ANALYZE ${quote(t.name)}`, read: count }];
      return own.map((ix) => {
        // A partial index can only be scanned under its own condition.
        const where = ix.partial ? (/\)\s*(WHERE\s[\s\S]+)$/i.exec(ix.sql ?? '')?.[1] ?? '') : '';
        return {
          analyze: `ANALYZE ${quote(ix.name)}`,
          read: `${count} INDEXED BY ${quote(ix.name)} ${where}`,
        };
      });
    });
  }

  /**
   * Full `ANALYZE`, made visible to every open connection.
   *
   * SQLite loads `sqlite_stat1` together with the schema and does not look
   * at it again, so the reader workers kept the statistics of the moment
   * they connected — at crawl start, those of an empty project. Creating
   * and dropping a view changes the schema version, which makes the other
   * connections reload schema and statistics before their next statement.
   *
   * A plain `ANALYZE` holds the write lock for the whole scan: 0.5 s at
   * 100k URLs / 2.4M links, and 4.6 s when the file has to come from disk.
   * Marking a URL writes on the main thread, so the window froze for that
   * long. On a worker this therefore
   *  - reads every index before it takes the lock, so that no disk read
   *    happens under it (one links index: 3-6 s cold, 0.15 s once read);
   *  - goes index by index and stays off the lock after each transaction
   *    for as long as it held it. SQLite makes a waiting connection retry
   *    at growing intervals, never longer than it has already waited, so
   *    that gap is always long enough to let it in.
   */
  analyze(): void {
    if (this.readOnly) return;
    try {
      const steps = this.analyzeSteps();
      const shareLock = !isMainThread && this.txDepth === 0;
      if (shareLock) {
        try {
          for (const step of steps) this.db.prepare(step.read).get();
        } catch {
          /* only costs a longer lock below */
        }
      }
      for (let i = 0; i < steps.length; ) {
        const heldMs = this.runInTransaction(() => {
          const started = performance.now();
          do {
            this.db.exec(steps[i++]!.analyze);
          } while (i < steps.length && performance.now() - started < ANALYZE_LOCK_MS);
          if (i >= steps.length) {
            this.db.exec(
              `CREATE VIEW fc_stats_reload AS SELECT 1;
               DROP VIEW fc_stats_reload;`,
            );
          }
          return performance.now() - started;
        });
        if (shareLock && i < steps.length) sleepSync(heldMs + 5);
      }
    } catch {
      /* statistics are an optimisation, never a correctness input */
    }
  }

  /** Force a passive WAL → main-DB checkpoint so the on-disk
   *  `.seoproject` file is fully self-contained. Called by the
   *  encrypted-snapshot exporter before it reads the file bytes. */
  walCheckpoint(): void {
    try {
      this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    } catch {
      /* checkpoint can fail if a reader holds the lock — harmless */
    }
  }

  /**
   * `VACUUM INTO` — a transactionally consistent, self-contained copy of
   * the database at `targetPath`. One synchronous call that reads every
   * page, so the desktop host runs it on the maintenance worker; it is
   * exposed here so that worker (and the RAM-only main-thread fallback)
   * share one implementation.
   */
  vacuumInto(targetPath: string): void {
    this.db.exec(`VACUUM INTO '${targetPath.replace(/'/g, "''")}'`);
  }

  /**
   * Changes whenever the database content this connection can see has
   * changed: `PRAGMA data_version` moves on every commit by ANOTHER
   * connection (the writer / maintenance workers), `total_changes()` on
   * every row this connection wrote itself (RAM-only mode, main-thread
   * fallbacks). Together they key the host's overview cache — two equal
   * signatures mean the aggregate would return the same numbers.
   */
  dataSignature(): string {
    const v = (this.db.prepare('PRAGMA data_version').get() as { data_version: number })
      .data_version;
    const c = (this.db.prepare('SELECT total_changes() AS c').get() as { c: number }).c;
    return `${v}:${c}`;
  }

  getMeta(key: string): string | null {
    const row = this.db
      .prepare('SELECT value FROM project_meta WHERE key = ?')
      .get(key) as { value: string } | undefined;
    return row?.value ?? null;
  }

  /**
   * Issue checks silenced for this project — the `disabledIssues` half of
   * the crawl config, mirrored into `meta` so every ProjectDb instance on
   * this file (main thread, reader workers, CLI) applies the same list
   * without being handed the config. Written by the desktop whenever the
   * config is saved or a crawl starts.
   */
  setDisabledIssues(list: readonly string[]): void {
    const normalized = normalizeDisabledIssues(list);
    const next = normalized.length === 0 ? '' : JSON.stringify(normalized);
    if ((this.getMeta(DISABLED_ISSUES_META_KEY) ?? '') === next) return;
    this.setMeta(DISABLED_ISSUES_META_KEY, next);
  }

  /** Mirrors the "normalise before duplicate-URL check" toggle for the SQL side. */
  setDedupePreNormalize(on: boolean): void {
    const next = on ? '1' : '0';
    if ((this.getMeta(DEDUPE_PRE_NORMALIZE_META_KEY) ?? '1') === next) return;
    this.setMeta(DEDUPE_PRE_NORMALIZE_META_KEY, next);
  }

  /**
   * Applies the parts of a crawl config that SQL has to know about —
   * silenced issue checks and the duplicate-URL comparison key. Called
   * whenever the desktop saves a config or starts a crawl.
   */
  applyCrawlConfigFlags(config: {
    disabledIssues?: readonly string[];
    dedupePreNormalize?: boolean;
    issueSeverityOverrides?: Partial<Record<string, string>>;
  }): void {
    this.setDisabledIssues(config.disabledIssues ?? []);
    this.setDedupePreNormalize(config.dedupePreNormalize ?? true);
    this.setIssueSeverityOverrides(config.issueSeverityOverrides ?? {});
  }

  /** Per-project issue severity changes, mirrored into `meta` like the
   *  disabled list so reports, exports and the CLI apply them too. */
  setIssueSeverityOverrides(raw: unknown): void {
    const normalized = normalizeSeverityOverrides(raw);
    const next = Object.keys(normalized).length === 0 ? '' : JSON.stringify(normalized);
    if ((this.getMeta(SEVERITY_OVERRIDES_META_KEY) ?? '') === next) return;
    this.setMeta(SEVERITY_OVERRIDES_META_KEY, next);
  }

  getIssueSeverityOverrides(): IssueSeverityOverrides {
    const raw = this.getMeta(SEVERITY_OVERRIDES_META_KEY);
    if (!raw) return {};
    try {
      return normalizeSeverityOverrides(JSON.parse(raw));
    } catch {
      return {};
    }
  }

  /** The silenced issue categories, as a set. Empty when none. */
  getDisabledIssues(): ReadonlySet<UrlCategory> {
    const raw = this.getMeta(DISABLED_ISSUES_META_KEY);
    if (!raw) return EMPTY_DISABLED;
    if (raw === this.disabledIssuesRaw && this.disabledIssuesSet) return this.disabledIssuesSet;
    let list: unknown = [];
    try {
      list = JSON.parse(raw);
    } catch {
      list = [];
    }
    const set = new Set(normalizeDisabledIssues(Array.isArray(list) ? (list as string[]) : []));
    this.disabledIssuesRaw = raw;
    this.disabledIssuesSet = set;
    return set;
  }

  /** Zeroes the counters of silenced checks so every consumer of
   *  `OverviewCounts` (sidebar, reports, webhook, MCP) agrees. */
  private silenceDisabledIssues(issues: OverviewCounts['issues']): OverviewCounts['issues'] {
    const disabled = this.getDisabledIssues();
    if (disabled.size === 0) return issues;
    const out = { ...issues };
    for (const cat of disabled) {
      const key = ISSUE_COUNT_KEY.get(cat);
      if (key) (out as Record<string, number>)[key] = 0;
    }
    return out;
  }

  setMeta(key: string, value: string): void {
    this.db
      .prepare(
        `INSERT INTO project_meta (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      )
      .run(key, value);
  }

  /**
   * Atomic batch write for the per-URL hot path. Replaces the previous
   * "upsertUrl then runInTransaction({ setHeaders, setSource,
   * insertLinks, insertImages })" sequence with a single transaction
   * that runs in one trip across the writer-worker boundary — half
   * the IPC round-trips, one transaction commit instead of two
   * sequential commits, and atomic visibility (a reader can never see
   * a URL row without its links).
   */
  writeFetchedUrl(payload: {
    upsert: UpsertUrlInput;
    headers: ReadonlyArray<readonly [string, string]> | null;
    storeBody: { body: string; maxBytes: number } | null;
    links: DiscoveredLink[];
    images: DiscoveredImage[];
    /**
     * `og:image` / `twitter:image` targets. Registered in `images` so the
     * post-crawl size probe measures them for the share-card size checks,
     * but given no `image_usages` row: they aren't on-page images, so
     * they never count toward Missing Alt or the Images tab.
     */
    socialImages?: DiscoveredImage[];
    /**
     * Whether the crawl is recording this page's link graph at all
     * (Spider → Crawl → Store for hyperlinks / iframes / invalid links).
     * When false, `links` is empty because nothing is being recorded —
     * not because the page has none — so the rows an earlier crawl
     * stored are left in place. Defaults to true for CLI / test callers.
     */
    storeLinks?: boolean;
    /** Same contract for `image_usages` (Spider → Crawl → Store → Images). */
    storeImages?: boolean;
    /**
     * Scripts / stylesheets / fonts / media the page references. Recorded
     * in `resource_usages` under the `storeLinks` gate so a resource row's
     * Inlinks tab can list the pages that embed it.
     */
    resources?: DiscoveredResource[];
    /** The page's uncrawlable links (Spider → Crawl → Store → Uncrawlable). */
    uncrawlableLinks?: UncrawlableLink[];
    /** Same contract as `storeLinks`, for `uncrawlable_links`. */
    storeUncrawlableLinks?: boolean;
    fromDepth: number;
  }): { urlId: number } {
    return this.runInTransaction(() => {
      const urlId = this.upsertUrl(payload.upsert);
      if (urlId && payload.headers && payload.headers.length > 0) {
        this.setUrlHeaders(urlId, payload.headers);
      }
      if (urlId && payload.storeBody) {
        try {
          this.setUrlSource(urlId, payload.storeBody.body, payload.storeBody.maxBytes);
        } catch {
          /* best-effort — a snapshot failure must not abort the whole batch */
        }
      }
      if (urlId) {
        // Re-crawl safety. A URL can be fetched more than once — manual
        // "Re-Spider", crash-recovery resume, or re-running a crawl
        // without Clear. `insertLinks` / `insertImages` are plain
        // INSERTs, so without clearing the page's previous rows first
        // every re-fetch would DUPLICATE its link + image-usage rows,
        // inflating broken-link counts and every other link/image
        // metric. Delete unconditionally (a no-op on a first crawl, both
        // DELETEs are index-backed) so the page's link + image set
        // always reflects the latest fetch.
        //
        // Each DELETE is gated on its Store flag. With storage switched
        // off the crawler ships an empty list, and wiping first would
        // erase what a previous crawl (storage on) had recorded — every
        // resume / Re-Spider silently zeroed the page's Inlinks and
        // Outlinks and dropped it from its neighbours' inlink counts.
        if (payload.storeLinks ?? true) {
          this.db.prepare('DELETE FROM links WHERE from_url_id = ?').run(urlId);
          if (payload.links.length > 0) {
            this.insertLinks(urlId, payload.links, payload.fromDepth);
          }
          if (payload.resources) {
            this.db.prepare('DELETE FROM resource_usages WHERE from_url_id = ?').run(urlId);
            if (payload.resources.length > 0) this.insertResources(urlId, payload.resources);
          }
        }
        if (payload.storeUncrawlableLinks ?? true) {
          this.db.prepare('DELETE FROM uncrawlable_links WHERE from_url_id = ?').run(urlId);
          if (payload.uncrawlableLinks && payload.uncrawlableLinks.length > 0) {
            this.insertUncrawlableLinks(urlId, payload.uncrawlableLinks);
          }
        }
        if (payload.storeImages ?? true) {
          // `images.occurrences` is a running tally of how many pages use each
          // image. Deleting this page's usage rows must first decrement that
          // tally for the affected images, otherwise the re-insert via
          // `insertImages` (which does `occurrences + 1`) drifts the count
          // upward without bound on every re-crawl / Re-Spider / resume.
          // Decrement-then-reinsert nets zero for images still on the page and
          // correctly drops images that vanished from it.
          this.db
            .prepare(
              `UPDATE images SET occurrences = occurrences - 1
               WHERE id IN (SELECT image_id FROM image_usages WHERE from_url_id = ?)`,
            )
            .run(urlId);
          this.db
            .prepare('DELETE FROM image_usages WHERE from_url_id = ?')
            .run(urlId);
          if (payload.images.length > 0) {
            this.insertImages(urlId, payload.images);
          }
        }
        if (payload.socialImages && payload.socialImages.length > 0) {
          this.registerProbeOnlyImages(payload.socialImages);
        }
      }
      return { urlId };
    });
  }

  getAllUrls(): string[] {
    return (
      this.db.prepare('SELECT url FROM urls').all() as unknown as { url: string }[]
    ).map((r) => r.url);
  }

  /**
   * Internal non-HTML rows — images, CSS, JS, fonts, media. Used to seed the
   * crawler's subresource budget quota when resuming, so a resumed crawl
   * doesn't hand out a fresh allowance on top of what it already spent.
   *
   * Approximate by design: a `.pdf` reached through an ordinary hyperlink
   * counts here too even though it was never admitted as a subresource. That
   * only makes the quota slightly more conservative after a resume, which is
   * the safe direction for a rail whose job is to stop assets from crowding
   * out pages.
   */
  countSubresourceUrls(): number {
    return (
      this.db
        .prepare(
          "SELECT COUNT(*) AS c FROM urls WHERE is_external = 0 AND content_kind <> 'html'",
        )
        .get() as { c: number }
    ).c;
  }

  countCrawledUrls(): number {
    return (
      this.db
        .prepare(
          'SELECT COUNT(*) AS c FROM urls WHERE status_code IS NOT NULL AND is_external = 0',
        )
        .get() as { c: number }
    ).c;
  }

  /**
   * Internal link targets that were discovered via the links table but are
   * not yet present in the urls table (never crawled). Returns the minimum
   * depth at which each pending URL was discovered.
   */
  /** url-keyed audit tables with no FK to `urls` — must be wiped explicitly
   *  on delete (ON DELETE CASCADE doesn't reach them). Kept in sync with
   *  `deleteByDomain`, which clears the same set. */
  private static readonly URL_KEYED_AUDIT_TABLES = [
    'pagespeed_results',
    'crux_results',
    'spelling_results',
    'gsc_results',
    'ga4_results',
    'metrica_results',
    'ai_results',
    'seo_results',
    'gsc_inspection_results',
  ] as const;

  deleteUrl(id: number): void {
    // `urls_issues` and the url-keyed audit tables have no FK to `urls`, so
    // the `ON DELETE CASCADE` that cleans links/headers/images doesn't reach
    // them — wipe them explicitly or a deleted URL leaves orphan rows that
    // inflate `getIssueCounts()`, re-attach stale audit data on re-crawl, and
    // resurface the URL as a GSC/GA4 cross-source "orphan". These must run
    // before the parent `urls` row vanishes (they resolve the URL from it).
    this.runInTransaction(() => {
      for (const table of ProjectDb.URL_KEYED_AUDIT_TABLES) {
        this.db
          .prepare(`DELETE FROM ${table} WHERE url = (SELECT url FROM urls WHERE id = ?)`)
          .run(id);
      }
      this.db.prepare('DELETE FROM urls_issues WHERE url_id = ?').run(id);
      this.db.prepare('DELETE FROM urls WHERE id = ?').run(id);
    });
  }

  /**
   * Flag a URL as about to be re-fetched.
   *
   * This deliberately leaves the stored response in place. It used to
   * blank `status_code` / `indexability` so the row read as "fetching",
   * but that threw away the only baseline the change detector has: the
   * upsert decides `changed` by diffing the incoming row against the
   * stored one, and a blanked row looks like a never-fetched stub, so
   * every Re-Spider came back unflagged. Keeping the old values also
   * means a re-fetch that fails outright no longer wipes good data off
   * the row — it stays visible until a real response replaces it.
   *
   * The `changed` reset is what makes the flag describe THIS re-spider
   * rather than whatever an earlier one found.
   */
  markUrlForRecrawl(id: number): void {
    this.db
      .prepare('UPDATE urls SET changed = 0 WHERE id = ? AND is_external = 0')
      .run(id);
  }

  markUrlsForRecrawl(ids: number[]): void {
    if (ids.length === 0) return;
    // Chunk the id list — a multi-row table selection can exceed SQLite's
    // ~32 K bound-parameter limit, which would throw `too many SQL
    // variables` and fail the whole operation.
    const CHUNK = 500;
    for (let i = 0; i < ids.length; i += CHUNK) {
      const slice = ids.slice(i, i + CHUNK);
      const placeholders = slice.map(() => '?').join(',');
      this.db
        .prepare(
          `UPDATE urls SET changed = 0
           WHERE id IN (${placeholders}) AND is_external = 0`,
        )
        .run(...slice);
    }
  }

  /** Crawl depth recorded for a URL, or null if it isn't in the project.
   *  Lets a Re-Spider re-queue a page at the depth it was found at
   *  instead of pretending every re-fetched URL is a root-level seed. */
  getUrlDepth(url: string): number | null {
    const row = this.db.prepare('SELECT depth FROM urls WHERE url = ?').get(url) as
      | { depth: number | null }
      | undefined;
    return row?.depth ?? null;
  }

  /** Clear every change flag. Runs at the start of a refresh crawl so the
   *  green markers describe that run and not a previous one. */
  clearChangedFlags(): void {
    this.db.exec('UPDATE urls SET changed = 0 WHERE changed != 0');
  }

  /** Same, restricted to the URLs a targeted Re-Spider is about to
   *  re-fetch — markers on pages it won't touch stay as they were. */
  clearChangedFlagsForUrls(urls: string[]): void {
    if (urls.length === 0) return;
    const CHUNK = 500;
    for (let i = 0; i < urls.length; i += CHUNK) {
      const slice = urls.slice(i, i + CHUNK);
      const placeholders = slice.map(() => '?').join(',');
      this.db
        .prepare(`UPDATE urls SET changed = 0 WHERE url IN (${placeholders})`)
        .run(...slice);
    }
  }

  /**
   * Auto Compare Crawls: copy the crawl that is about to be replaced into
   * `previous_crawl_*` so the next crawl can be compared with it — the
   * internal HTML pages the compare view diffs, plus the issue counters.
   * An empty project leaves no snapshot behind: there is nothing to
   * compare with. Returns the number of pages kept.
   */
  snapshotForCompare(): number {
    const issues = this.getOverviewCounts().issues;
    return this.runInTransaction(() => {
      this.db.exec('DELETE FROM previous_crawl_urls; DELETE FROM previous_crawl_info;');
      const kept = Number(
        this.db
          .prepare(
            `INSERT INTO previous_crawl_urls
               (url, status_code, title, meta_description, h1, canonical, indexability, response_time_ms)
             SELECT url, status_code, title, meta_description, h1, canonical, indexability, response_time_ms
               FROM urls
              WHERE is_external = 0 AND content_kind = 'html'`,
          )
          .run().changes,
      );
      if (kept > 0) {
        this.db
          .prepare(
            `INSERT INTO previous_crawl_info (id, taken_at, start_url, issue_counts)
             VALUES (1, ?, ?, ?)`,
          )
          .run(
            new Date().toISOString(),
            this.getMeta('lastStartUrl') ?? this.getMeta('startUrl') ?? null,
            JSON.stringify(issues),
          );
      }
      return kept;
    });
  }

  /**
   * What changed between the previous crawl's snapshot and the project as
   * it stands now — the same categories and rules as `compareCrawls`
   * (core), worked out in SQL against one database instead of two maps in
   * memory, plus the issue checks whose page count moved. Null when no
   * snapshot exists. Read-only, so the desktop runs it on a reader worker.
   */
  compareWithPreviousCrawl(
    perCategoryLimit = 5000,
    responseTimeThresholdMs = 500,
  ): PreviousCrawlComparison | null {
    const info = this.db
      .prepare('SELECT taken_at, start_url, issue_counts FROM previous_crawl_info WHERE id = 1')
      .get() as { taken_at: string; start_url: string | null; issue_counts: string } | undefined;
    if (!info) return null;
    const limit = Math.max(0, Math.floor(perCategoryLimit));
    const counts: Record<CompareCategory, number> = {
      added: 0,
      removed: 0,
      status: 0,
      title: 0,
      meta: 0,
      h1: 0,
      canonical: 0,
      indexability: 0,
      response_time: 0,
    };
    const sampleCounts: Record<CompareCategory, number> = { ...counts };
    const samples: CompareDiffRow[] = [];
    const push = (row: CompareDiffRow): void => {
      counts[row.category]++;
      if (sampleCounts[row.category] < limit) {
        samples.push(row);
        sampleCounts[row.category]++;
      }
    };
    const status = (v: number | null): string | null => (v === null ? null : String(v));
    const CURRENT = `is_external = 0 AND content_kind = 'html'`;

    const totalCurrent = (
      this.db.prepare(`SELECT COUNT(*) AS c FROM urls WHERE ${CURRENT}`).get() as { c: number }
    ).c;
    const totalPrevious = (
      this.db.prepare('SELECT COUNT(*) AS c FROM previous_crawl_urls').get() as { c: number }
    ).c;

    // Added: on the site now, not in the previous crawl.
    const added = this.db
      .prepare(
        `SELECT u.url, u.status_code FROM urls u
          WHERE u.is_external = 0 AND u.content_kind = 'html'
            AND NOT EXISTS (SELECT 1 FROM previous_crawl_urls p WHERE p.url = u.url)
          ORDER BY u.id`,
      )
      .iterate() as Iterable<{ url: string; status_code: number | null }>;
    for (const r of added) push({ url: r.url, category: 'added', before: null, after: status(r.status_code) });

    // Removed: in the previous crawl, gone (or no longer internal HTML) now.
    const removed = this.db
      .prepare(
        `SELECT p.url, p.status_code FROM previous_crawl_urls p
          WHERE NOT EXISTS (
            SELECT 1 FROM urls u WHERE u.url = p.url AND u.is_external = 0 AND u.content_kind = 'html'
          )
          ORDER BY p.url`,
      )
      .iterate() as Iterable<{ url: string; status_code: number | null }>;
    for (const r of removed) push({ url: r.url, category: 'removed', before: status(r.status_code), after: null });

    // Field-level changes on pages present in both.
    const both = this.db
      .prepare(
        `SELECT p.url,
                p.status_code AS a_status, u.status_code AS b_status,
                p.title AS a_title, u.title AS b_title,
                p.meta_description AS a_meta, u.meta_description AS b_meta,
                p.h1 AS a_h1, u.h1 AS b_h1,
                p.canonical AS a_canonical, u.canonical AS b_canonical,
                p.indexability AS a_index, u.indexability AS b_index,
                p.response_time_ms AS a_rt, u.response_time_ms AS b_rt
           FROM previous_crawl_urls p
           JOIN urls u ON u.url = p.url
          WHERE u.is_external = 0 AND u.content_kind = 'html'
          ORDER BY u.id`,
      )
      .iterate() as Iterable<{
      url: string;
      a_status: number | null;
      b_status: number | null;
      a_title: string | null;
      b_title: string | null;
      a_meta: string | null;
      b_meta: string | null;
      a_h1: string | null;
      b_h1: string | null;
      a_canonical: string | null;
      b_canonical: string | null;
      a_index: string | null;
      b_index: string | null;
      a_rt: number | null;
      b_rt: number | null;
    }>;
    for (const r of both) {
      if (r.a_status !== r.b_status) {
        push({ url: r.url, category: 'status', before: status(r.a_status), after: status(r.b_status) });
      }
      if ((r.a_title ?? '') !== (r.b_title ?? '')) {
        push({ url: r.url, category: 'title', before: r.a_title, after: r.b_title });
      }
      if ((r.a_meta ?? '') !== (r.b_meta ?? '')) {
        push({ url: r.url, category: 'meta', before: r.a_meta, after: r.b_meta });
      }
      if ((r.a_h1 ?? '') !== (r.b_h1 ?? '')) {
        push({ url: r.url, category: 'h1', before: r.a_h1, after: r.b_h1 });
      }
      if ((r.a_canonical ?? '') !== (r.b_canonical ?? '')) {
        push({ url: r.url, category: 'canonical', before: r.a_canonical, after: r.b_canonical });
      }
      if (r.a_index !== r.b_index) {
        push({ url: r.url, category: 'indexability', before: r.a_index, after: r.b_index });
      }
      if (Math.abs((r.a_rt ?? 0) - (r.b_rt ?? 0)) >= responseTimeThresholdMs) {
        push({
          url: r.url,
          category: 'response_time',
          before: r.a_rt !== null ? `${r.a_rt} ms` : null,
          after: r.b_rt !== null ? `${r.b_rt} ms` : null,
        });
      }
    }

    // Issue-level view: checks whose page count moved. A counter the
    // snapshot predates (a check added since) has no "before" and is skipped.
    let previousIssues: OverviewCounts['issues'] | null = null;
    try {
      previousIssues = JSON.parse(info.issue_counts) as OverviewCounts['issues'];
    } catch {
      previousIssues = null;
    }
    const issues: IssueCountDelta[] = [];
    if (previousIssues) {
      const currentIssues = this.getOverviewCounts().issues;
      const disabled = this.getDisabledIssues();
      for (const group of ISSUE_GROUPS) {
        for (const def of group.items) {
          if (disabled.has(def.category)) continue;
          const before = issueCount(previousIssues, def) ?? null;
          const after = issueCount(currentIssues, def) ?? null;
          if (before === null || after === null || before === after) continue;
          issues.push({ category: def.category, group: group.label, label: def.label, before, after });
        }
      }
      issues.sort((a, b) => Math.abs(b.after - b.before) - Math.abs(a.after - a.before));
    }

    return {
      previousTakenAt: info.taken_at,
      previousStartUrl: info.start_url,
      totalPrevious,
      totalCurrent,
      counts,
      samples,
      issues,
    };
  }

  /** How many URLs the last refresh crawl found different. Drives the
   *  "N changed" summary the status bar shows after a re-spider. */
  countChangedUrls(): number {
    return (
      this.db.prepare('SELECT COUNT(*) AS c FROM urls WHERE changed = 1').get() as {
        c: number;
      }
    ).c;
  }

  /**
   * Every internal URL that already holds a response, as re-crawl seeds.
   *
   * Used when the user presses Start again on a site that is already
   * crawled: rather than resuming a finished crawl (which has nothing
   * left to do), every known page is re-fetched so the report reflects
   * the site as it stands now. Ordered by depth so the re-crawl walks
   * the site top-down, same as a first crawl.
   */
  getCrawledInternalUrls(): { url: string; depth: number }[] {
    return this.db
      .prepare(
        `SELECT url, depth FROM urls
         WHERE is_external = 0 AND status_code IS NOT NULL
         ORDER BY depth ASC, id ASC`,
      )
      .all() as unknown as { url: string; depth: number }[];
  }

  /**
   * Mark rows with a colour, or clear the mark with `null`. The user's
   * own annotation: no crawl pass reads or writes it. Returns the number
   * of rows changed.
   */
  setUrlMark(ids: number[], color: UrlMarkColor | null): number {
    if (color !== null && !isUrlMarkColor(color)) return 0;
    return this.updateUrlAnnotation('mark_color', ids, color);
  }

  /**
   * Set the note on rows, or delete it with `null`. A note of only
   * whitespace is a deleted note; anything past `URL_NOTE_MAX_LENGTH` is
   * cut off. Returns the number of rows changed.
   */
  setUrlNote(ids: number[], note: string | null): number {
    return this.updateUrlAnnotation('note', ids, normalizeUrlNote(note));
  }

  private updateUrlAnnotation(
    column: 'mark_color' | 'note',
    ids: number[],
    value: string | null,
  ): number {
    if (ids.length === 0) return 0;
    const CHUNK = 500;
    let changed = 0;
    this.runInTransaction(() => {
      for (let i = 0; i < ids.length; i += CHUNK) {
        const slice = ids.slice(i, i + CHUNK);
        const placeholders = slice.map(() => '?').join(',');
        changed += Number(
          this.db
            .prepare(`UPDATE urls SET ${column} = ? WHERE id IN (${placeholders})`)
            .run(value, ...slice).changes,
        );
      }
    });
    return changed;
  }

  /** The colour and note of each of `ids` that still exists. */
  getUrlAnnotations(ids: number[]): { id: number; markColor: UrlMarkColor | null; note: string | null }[] {
    const out: { id: number; markColor: UrlMarkColor | null; note: string | null }[] = [];
    const CHUNK = 500;
    for (let i = 0; i < ids.length; i += CHUNK) {
      const slice = ids.slice(i, i + CHUNK);
      const placeholders = slice.map(() => '?').join(',');
      const rows = this.db
        .prepare(`SELECT id, mark_color, note FROM urls WHERE id IN (${placeholders})`)
        .all(...slice) as unknown as { id: number; mark_color: string | null; note: string | null }[];
      for (const r of rows) {
        out.push({
          id: r.id,
          markColor: isUrlMarkColor(r.mark_color) ? r.mark_color : null,
          note: r.note,
        });
      }
    }
    return out;
  }

  /** How many rows carry a colour or a note — what a Clear would take with it. */
  countAnnotatedUrls(): number {
    return (
      this.db
        .prepare(
          'SELECT COUNT(*) AS c FROM urls WHERE mark_color IS NOT NULL OR note IS NOT NULL',
        )
        .get() as { c: number }
    ).c;
  }

  deleteUrls(ids: number[]): void {
    if (ids.length === 0) return;
    // Chunk to stay under SQLite's bound-parameter limit; wrap in one
    // transaction so the urls + urls_issues + audit-table deletes are atomic.
    // `urls_issues` and the url-keyed audit tables have no FK to `urls`
    // (see `deleteUrl`), so they're wiped explicitly — same six tables as
    // `deleteByDomain`, else deleted URLs leave orphan analytics/AI rows.
    const CHUNK = 500;
    this.runInTransaction(() => {
      for (let i = 0; i < ids.length; i += CHUNK) {
        const slice = ids.slice(i, i + CHUNK);
        const placeholders = slice.map(() => '?').join(',');
        for (const table of ProjectDb.URL_KEYED_AUDIT_TABLES) {
          this.db
            .prepare(
              `DELETE FROM ${table}
                WHERE url IN (SELECT url FROM urls WHERE id IN (${placeholders}))`,
            )
            .run(...slice);
        }
        this.db
          .prepare(`DELETE FROM urls_issues WHERE url_id IN (${placeholders})`)
          .run(...slice);
        this.db
          .prepare(`DELETE FROM urls WHERE id IN (${placeholders})`)
          .run(...slice);
      }
    });
  }

  /** Look up the URL strings for a batch of ids, in ascending id order. */
  getUrlsByIds(ids: number[]): string[] {
    if (ids.length === 0) return [];
    // Sort then chunk: each chunk query is `ORDER BY id`, so the
    // concatenated result stays globally id-ordered while staying under
    // SQLite's bound-parameter limit.
    const CHUNK = 500;
    const sorted = [...ids].sort((a, b) => a - b);
    const out: string[] = [];
    for (let i = 0; i < sorted.length; i += CHUNK) {
      const slice = sorted.slice(i, i + CHUNK);
      const placeholders = slice.map(() => '?').join(',');
      const rows = this.db
        .prepare(
          `SELECT url FROM urls WHERE id IN (${placeholders}) ORDER BY id`,
        )
        .all(...slice) as unknown as { url: string }[];
      for (const r of rows) out.push(r.url);
    }
    return out;
  }

  /**
   * Look up URL strings for a batch of ids, preserving the caller's id
   * order rather than the table's.
   *
   * The grid's context menu passes ids in the order the rows appear on
   * screen — which, once the user has sorted or filtered, has nothing to
   * do with ascending id. Copying "8 URLs" in a different order than the
   * eight rows the user is looking at is a small betrayal, so callers
   * that care about display order use this instead of
   * {@link getUrlsByIds}. Ids with no matching row are skipped.
   */
  getUrlsByIdsInOrder(ids: number[]): string[] {
    if (ids.length === 0) return [];
    const CHUNK = 500;
    const byId = new Map<number, string>();
    const unique = [...new Set(ids)];
    for (let i = 0; i < unique.length; i += CHUNK) {
      const slice = unique.slice(i, i + CHUNK);
      const placeholders = slice.map(() => '?').join(',');
      const rows = this.db
        .prepare(`SELECT id, url FROM urls WHERE id IN (${placeholders})`)
        .all(...slice) as unknown as { id: number; url: string }[];
      for (const r of rows) byId.set(r.id, r.url);
    }
    const out: string[] = [];
    for (const id of ids) {
      const url = byId.get(id);
      if (url !== undefined) out.push(url);
    }
    return out;
  }

  getUrlRowById(id: number): { url: string; depth: number; isExternal: number } | null {
    const row = this.db
      .prepare('SELECT url, depth, is_external FROM urls WHERE id = ?')
      .get(id) as { url: string; depth: number; is_external: number } | undefined;
    return row
      ? { url: row.url, depth: row.depth, isExternal: row.is_external }
      : null;
  }

  getUnprobedExternalUrls(): string[] {
    return (
      this.db
        .prepare(
          'SELECT url FROM urls WHERE is_external = 1 AND status_code IS NULL',
        )
        .all() as unknown as { url: string }[]
    ).map((r) => r.url);
  }

  updateExternalProbe(
    url: string,
    patch: {
      statusCode: number | null;
      statusText?: string | null;
      contentType?: string | null;
      /**
       * Overrides the kind read from `contentType` — set when the answer is
       * an error page or a redirect for a URL with an asset extension, so a
       * 404 `.png` serving an HTML error page stays an image.
       */
      contentKind?: ContentKind | null;
      contentLength?: number | null;
      responseTimeMs?: number | null;
      redirectTarget?: string | null;
      /** Bot protection answered instead of the page — e.g. "Cloudflare challenge (HTTP 403)". */
      botBlocked?: string | null;
      /**
       * The probe was deliberately not sent (e.g. a private address). Stored
       * with a NULL status like a failure, but as its own state with this
       * reason, so it never reads as a link that did not answer.
       */
      skipped?: string | null;
    },
  ): void {
    // Re-classify the external stub's content_kind from the probed
    // Content-Type. Stubs are inserted as 'other' before they're probed;
    // without this an external HTML page never leaves the 'other' bucket,
    // so the `external:html` filter stays empty. COALESCE keeps the prior
    // value when the probe returned no usable Content-Type.
    const contentKind = patch.contentKind ?? contentKindFromType(patch.contentType);
    // Derive indexability from the probed status. External stubs are inserted
    // with a placeholder 'indexable'; without recomputing here, a link that
    // 404s, is bot-blocked, or never responded would stay reported as
    // "indexable" (misleading, and inflates the Indexable count).
    const status = patch.botBlocked ? null : patch.statusCode;
    let indexability: string;
    let indexabilityReason: string | null;
    if (patch.botBlocked) {
      // A challenge page is the CDN's answer, not the link target's — it
      // says nothing about whether the link works, so it is no "broken
      // external link".
      indexability = 'unknown:bot-blocked';
      indexabilityReason = `Blocked by bot protection — ${patch.botBlocked}`;
    } else if (patch.skipped) {
      indexability = 'unknown:skipped';
      indexabilityReason = patch.skipped;
    } else if (status === null) {
      indexability = 'non-indexable:no-response';
      indexabilityReason = 'No response';
    } else if (status >= 500) {
      indexability = 'non-indexable:server-error';
      indexabilityReason = `HTTP ${status}`;
    } else if (status >= 400) {
      indexability = 'non-indexable:client-error';
      indexabilityReason = `HTTP ${status}`;
    } else if (status >= 300) {
      indexability = 'non-indexable:redirect';
      indexabilityReason = `HTTP ${status}`;
    } else {
      indexability = 'indexable';
      indexabilityReason = null;
    }
    this.db
      .prepare(
        `UPDATE urls SET
           status_code = :status_code,
           status_text = :status_text,
           content_type = :content_type,
           content_kind = COALESCE(:content_kind, content_kind),
           content_length = :content_length,
           response_time_ms = :response_time_ms,
           indexability = :indexability,
           indexability_reason = :indexability_reason,
           redirect_target = COALESCE(:redirect_target, redirect_target)
         WHERE url = :url AND is_external = 1`,
      )
      .run({
        url,
        status_code: status,
        status_text: patch.statusText ?? null,
        content_type: patch.contentType ?? null,
        content_kind: contentKind,
        content_length: patch.contentLength ?? null,
        response_time_ms: patch.responseTimeMs ?? null,
        indexability,
        indexability_reason: indexabilityReason,
        redirect_target: patch.redirectTarget ?? null,
      });
  }

  /**
   * Internal URLs the crawler discovered as link targets but never
   * fetched (depth/queue/filter race), plus URLs explicitly marked for
   * re-crawl (status_code nulled out).
   *
   *   `excludeNofollow` — when true, drops URLs whose ONLY incoming
   *   internal links carry rel="nofollow". A URL referenced by both a
   *   nofollow and a follow link still qualifies (the follow link is
   *   what we'd crawl). Used when the active config has
   *   `followNofollow: false` so the drain loop and resume path don't
   *   silently crawl URLs the user explicitly asked to leave alone.
   */
  getPendingInternalLinks(
    opts: { excludeNofollow?: boolean } = {},
  ): { url: string; depth: number }[] {
    const followFilter = opts.excludeNofollow
      ? `AND (l.rel IS NULL OR l.rel NOT LIKE '%nofollow%')`
      : '';
    const discovered = this.db
      .prepare(
        // Hyperlinks only. The drain exists to catch pages a depth or
        // robots race skipped, and the non-hyperlink rows the Spider →
        // Crawl matrix can add — stored iframes, recorded malformed hrefs
        // — are declarations the user chose to record, not pages awaiting
        // a crawl. Every row predating that matrix is a hyperlink, so the
        // filter changes nothing for existing projects.
        `SELECT l.to_url AS url, MIN(u.depth) + 1 AS depth
         FROM links l
         JOIN urls u ON l.from_url_id = u.id
         WHERE l.is_internal = 1
           AND l.type = 'hyperlink'
           AND l.to_url NOT IN (SELECT url FROM urls)
           -- Links in an excluded position / selector are recorded, not
           -- followed; a target linked from elsewhere still qualifies.
           AND l.follow_excluded = 0
           ${followFilter}
         GROUP BY l.to_url`,
      )
      .all() as unknown as { url: string; depth: number }[];
    // Also include URLs that were previously crawled but have been marked
    // for re-crawl (status_code nulled out).
    const recrawl = this.db
      .prepare(
        `SELECT url, depth FROM urls
         WHERE is_external = 0 AND status_code IS NULL`,
      )
      .all() as unknown as { url: string; depth: number }[];
    return [...discovered, ...recrawl];
  }

  countUrls(): number {
    return (this.db.prepare('SELECT COUNT(*) AS c FROM urls').get() as { c: number }).c;
  }

  hasUrl(url: string): boolean {
    return this.db.prepare('SELECT 1 FROM urls WHERE url = ?').get(url) !== undefined;
  }

  upsertUrl(input: UpsertUrlInput): number {
    const params = {
      url: input.url,
      is_external: input.isExternal ? 1 : 0,
      content_kind: input.contentKind ?? 'html',
      status_code: input.statusCode ?? null,
      status_text: input.statusText ?? null,
      indexability: input.indexability ?? 'indexable',
      indexability_reason: input.indexabilityReason ?? null,
      title: input.title ?? null,
      title_length: input.title != null ? charLength(input.title) : null,
      meta_description: input.metaDescription ?? null,
      meta_description_length:
        input.metaDescription != null ? charLength(input.metaDescription) : null,
      h1: input.h1 ?? null,
      h1_length: input.h1 != null ? charLength(input.h1) : null,
      h1_count: input.h1Count ?? 0,
      h2_count: input.h2Count ?? 0,
      h3_count: input.h3Count ?? 0,
      h4_count: input.h4Count ?? 0,
      h5_count: input.h5Count ?? 0,
      h6_count: input.h6Count ?? 0,
      word_count: input.wordCount ?? null,
      canonical: input.canonical ?? null,
      canonical_resolved: input.canonicalResolved ?? null,
      canonical_distinct_count: input.canonicalDistinctCount ?? 0,
      canonical_cross_domain: input.canonicalCrossDomain ?? 0,
      canonical_count: input.canonicalCount ?? 0,
      canonical_http: input.canonicalHttp ?? null,
      meta_robots: input.metaRobots ?? null,
      x_robots_tag: input.xRobotsTag ?? null,
      content_type: input.contentType ?? null,
      content_length: input.contentLength ?? null,
      response_time_ms: input.responseTimeMs ?? null,
      depth: input.depth,
      outlinks: input.outlinks ?? 0,
      redirect_target: input.redirectTarget ?? null,
      images_count: input.imagesCount ?? 0,
      images_missing_alt: input.imagesMissingAlt ?? 0,
      lang: input.lang ?? null,
      viewport: input.viewport ?? null,
      og_title: input.ogTitle ?? null,
      og_description: input.ogDescription ?? null,
      og_image: input.ogImage ?? null,
      og_image_src: input.ogImageSrc ?? null,
      twitter_card: input.twitterCard ?? null,
      twitter_title: input.twitterTitle ?? null,
      twitter_description: input.twitterDescription ?? null,
      twitter_image: input.twitterImage ?? null,
      twitter_image_src: input.twitterImageSrc ?? null,
      meta_keywords: input.metaKeywords ?? null,
      meta_author: input.metaAuthor ?? null,
      meta_generator: input.metaGenerator ?? null,
      theme_color: input.themeColor ?? null,
      hsts: input.hsts ?? null,
      x_frame_options: input.xFrameOptions ?? null,
      x_content_type_options: input.xContentTypeOptions ?? null,
      content_encoding: input.contentEncoding ?? null,
      schema_types: input.schemaTypes ?? null,
      schema_block_count: input.schemaBlockCount ?? 0,
      schema_invalid_count: input.schemaInvalidCount ?? 0,
      pagination_next: input.paginationNext ?? null,
      pagination_prev: input.paginationPrev ?? null,
      hreflangs: input.hreflangs ?? null,
      videos: input.videos ?? null,
      hreflang_count: input.hreflangCount ?? 0,
      amphtml: input.amphtml ?? null,
      amp_page: input.ampPage ? 1 : 0,
      amp_validation_errors: input.ampValidationErrors ?? null,
      mobile_alternate: input.mobileAlternate ?? null,
      http_charset: input.httpCharset ?? null,
      meta_charset: input.metaCharset ?? null,
      canonical_outside_head: input.canonicalOutsideHead ?? 0,
      hreflang_outside_head: input.hreflangOutsideHead ?? 0,
      content_lang: input.contentLang ?? null,
      lang_mismatch: input.langMismatch ?? 0,
      soft_404: input.soft404 ?? 0,
      js_noindex: input.jsNoindex ?? 0,
      js_title_changed: input.jsTitleChanged ?? 0,
      js_title: input.jsTitle ?? null,
      minhash: input.minhash ?? null,
      favicon: input.favicon ?? null,
      mixed_content_count: input.mixedContentCount ?? 0,
      mixed_content_active: input.mixedContentActive ?? 0,
      mixed_content_passive: input.mixedContentPassive ?? 0,
      folder_depth: computeFolderDepth(input.url),
      query_param_count: computeQueryParamCount(input.url),
      csp: input.csp ?? null,
      referrer_policy: input.referrerPolicy ?? null,
      permissions_policy: input.permissionsPolicy ?? null,
      custom_search_hits: input.customSearchHits ?? null,
      meta_refresh: input.metaRefresh ?? null,
      meta_refresh_url: input.metaRefreshUrl ?? null,
      js_redirect_url: input.jsRedirectUrl ?? null,
      charset: input.charset ?? null,
      extraction_results: input.extractionResults ?? null,
      simhash: input.simhash ?? null,
      content_hash: input.contentHash ?? null,
      title_count: input.titleCount ?? 0,
      images_empty_alt: input.imagesEmptyAlt ?? 0,
      empty_anchor_count: input.emptyAnchorCount ?? 0,
      empty_href_count: input.emptyHrefCount ?? 0,
      anchor_too_long_count: input.anchorTooLongCount ?? 0,
      generic_anchor_count: input.genericAnchorCount ?? 0,
      target_blank_no_noopener_count: input.targetBlankNoNoopenerCount ?? 0,
      apple_touch_icon: input.appleTouchIcon ?? null,
      manifest_url: input.manifestUrl ?? null,
      feed_url: input.feedUrl ?? null,
      microdata_count: input.microdataCount ?? 0,
      rdfa_count: input.rdfaCount ?? 0,
      insecure_form_action_count: input.insecureFormActionCount ?? 0,
      missing_sri_count: input.missingSriCount ?? 0,
      title_pixel_width: input.titlePixelWidth ?? 0,
      meta_pixel_width: input.metaPixelWidth ?? 0,
      ttfb_ms: input.ttfbMs ?? null,
      cookies_count: input.cookiesCount ?? 0,
      cookies_insecure: input.cookiesInsecure ?? 0,
      cookies_no_httponly: input.cookiesNoHttpOnly ?? 0,
      cookies_no_samesite: input.cookiesNoSameSite ?? 0,
      http_protocol: input.httpProtocol ?? null,
      query_string_length: input.queryStringLength ?? 0,
      render_blocking_count: input.renderBlockingCount ?? 0,
      keep_alive: input.keepAlive === undefined ? -1 : input.keepAlive ? 1 : 0,
      analytics_trackers: input.analyticsTrackers ?? null,
      form_input_count: input.formInputCount ?? 0,
      form_input_unlabeled: input.formInputUnlabeled ?? 0,
      images_lazy: input.imagesLazy ?? 0,
      headings: input.headings ?? null,
      server_header: input.serverHeader ?? null,
      js_only_links_count: input.jsOnlyLinksCount ?? 0,
      text_code_ratio: input.textCodeRatio ?? null,
      flesch_reading_ease: input.fleschReadingEase ?? null,
      flesch_kincaid_grade: input.fleschKincaidGrade ?? null,
      gunning_fog_index: input.gunningFogIndex ?? null,
      sentence_count: input.sentenceCount ?? 0,
      complex_word_count: input.complexWordCount ?? 0,
      cors_allow_origin: input.corsAllowOrigin ?? null,
      cors_allow_credentials: input.corsAllowCredentials ?? -1,
      cors_allow_methods: input.corsAllowMethods ?? null,
      cors_allow_headers: input.corsAllowHeaders ?? null,
      images_responsive: input.imagesResponsive ?? 0,
      picture_count: input.pictureCount ?? 0,
      url_malformed: input.urlMalformed ?? 0,
      url_trap: input.urlTrap ?? null,
      og_type: input.ogType ?? null,
      og_url: input.ogUrl ?? null,
      og_site_name: input.ogSiteName ?? null,
      og_locale: input.ogLocale ?? null,
      android_icon: input.androidIcon ?? null,
      landmark_main: input.landmarkMain ?? 0,
      skip_link_present: input.skipLinkPresent ?? 0,
      aria_invalid_roles: input.ariaInvalidRoles ?? 0,
      schema_duplicate_ids: input.schemaDuplicateIds ?? 0,
      schema_unknown_types: input.schemaUnknownTypes ?? 0,
      schema_missing_required: input.schemaMissingRequired ?? 0,
      schema_missing_recommended: input.schemaMissingRecommended ?? 0,
      schema_findings: input.schemaFindings ?? null,
      heading_order_violations: input.headingOrderViolations ?? 0,
      subresource_request_count: input.subresourceRequestCount ?? 0,
    };

    const row = this.stmtUpsertUrl.get(params) as { id: number } | undefined;
    if (row?.id) return row.id;
    // Fallback: RETURNING may be skipped in some edge cases; look up by url.
    const fallback = this.stmtGetUrlId.get(input.url) as { id: number } | undefined;
    return fallback?.id ?? 0;
  }

  insertLinks(fromUrlId: number, links: DiscoveredLink[], fromDepth: number): void {
    if (links.length === 0) return;
    const CHUNK = 200;
    // A link back to the page it sits on is marked here, where the page URL
    // is known, so counting inlinks never has to look targets up.
    const pageUrl = (
      this.db.prepare('SELECT url FROM urls WHERE id = ?').get(fromUrlId) as
        | { url: string }
        | undefined
    )?.url;
    // Skip the inner BEGIN when the caller already opened a transaction
    // via `runInTransaction` — SQLite forbids nested BEGINs and the
    // outer transaction will commit our work atomically anyway.
    const ownsTx = !this.isInTransaction();
    if (ownsTx) this.db.exec('BEGIN');
    try {
      // Insert links in multi-row VALUES chunks — each chunk is a single
      // prepared statement + .run(), which is far cheaper than one .run()
      // per link.
      for (let i = 0; i < links.length; i += CHUNK) {
        const slice = links.slice(i, i + CHUNK);
        const placeholders = slice
          .map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .join(',');
        const args: (string | number | null)[] = [];
        for (const link of slice) {
          args.push(
            fromUrlId,
            link.toUrl,
            link.anchor,
            link.rel,
            link.isInternal ? 1 : 0,
            link.type,
            link.altText,
            link.target,
            link.pathType,
            link.linkPath,
            link.linkPosition,
            link.linkOrigin,
            link.toUrl === pageUrl ? 1 : 0,
            link.followExcluded ? 1 : 0,
          );
        }
        this.db
          .prepare(
            `INSERT INTO links (
               from_url_id, to_url, anchor, rel, is_internal,
               type, alt_text, target, path_type, link_path, link_position, link_origin, is_self,
               follow_excluded
             ) VALUES ${placeholders}`,
          )
          .run(...args);
      }

      // External stubs: also batched into multi-row inserts. ON CONFLICT
      // keeps already-known external URLs untouched.
      // A link the user excluded from following (link position / selector)
      // is kept as a link row only — no stub that would read as an
      // unchecked external URL.
      const externals = links.filter((l) => !l.isInternal && !l.followExcluded);
      if (externals.length > 0) {
        const externalDepth = fromDepth + 1;
        for (let i = 0; i < externals.length; i += CHUNK) {
          const slice = externals.slice(i, i + CHUNK);
          const placeholders = slice.map(() => `(?, 'other', ?, 1, 'indexable')`).join(',');
          const args: (string | number)[] = [];
          for (const link of slice) {
            args.push(link.toUrl, externalDepth);
          }
          this.db
            .prepare(
              `INSERT INTO urls (url, content_kind, depth, is_external, indexability)
               VALUES ${placeholders}
               ON CONFLICT(url) DO NOTHING`,
            )
            .run(...args);
        }
      }

      if (ownsTx) this.db.exec('COMMIT');
    } catch (err) {
      if (ownsTx) {
        try {
          this.db.exec('ROLLBACK');
        } catch {
          /* ignore secondary rollback failure */
        }
      }
      throw err;
    }
  }

  /**
   * Refill the materialised `urls_issues` table from a list of
   * `[issueKey, whereSql]` definitions. Each definition becomes a
   * single `INSERT … SELECT id, '<key>' FROM urls WHERE <clause>`
   * statement. Heavy correlated-subquery WHERE clauses (dead external
   * domain, duplicate URL post-norm, canonical chain multi-hop) run
   * exactly once per crawl, not once per sidebar tick — the table is
   * then GROUP BY'd in O(distinct keys) for the live counters.
   *
   * Truncate-then-insert is intentional: incremental upkeep would
   * require knowing which URLs each WHERE clause is sensitive to,
   * which we don't want to track per-clause. A single 100k-row
   * recompute on commodity hardware is < 200 ms (one pass per
   * definition; SQLite parses each WHERE once thanks to the prepared
   * statement cache).
   *
   * Wrapped in `runInTransaction` so renderers see either the
   * pre-pass state or the fully-rebuilt state — never a half-empty
   * issues table that would briefly show inflated zeros.
   */
  recomputeUrlsIssues(definitions: ReadonlyArray<readonly [string, string]>): void {
    this.runInTransaction(() => {
      this.db.exec('DELETE FROM urls_issues');
      for (const [issueKey, where] of definitions) {
        this.db
          .prepare(
            `INSERT OR IGNORE INTO urls_issues (url_id, issue_key)
               SELECT id, ? FROM urls WHERE ${where}`,
          )
          .run(issueKey);
      }
      this.setMeta(ISSUE_VERSION_META_KEY, ISSUE_MATERIALISATION_VERSION);
    });
  }

  /**
   * True when `urls_issues` was last built by an older definition set (or
   * never) and the project has rows — i.e. some sidebar counters would
   * read 0 until the next crawl. Cheap: one meta read, one COUNT.
   */
  issueMaterialisationStale(): boolean {
    if (this.getMeta(ISSUE_VERSION_META_KEY) === ISSUE_MATERIALISATION_VERSION) return false;
    return this.countUrls() > 0;
  }

  /**
   * Cooperatively-scheduled recompute. Identical end-state to
   * `recomputeUrlsIssues` but yields to the Node event loop between
   * each definition's INSERT, so the main thread can service IPC and
   * crawler callbacks instead of freezing for the full duration of
   * the 70+ correlated subqueries.
   *
   * Tradeoff vs. the sync version: every INSERT runs in its own tiny
   * transaction (a `DELETE` + N `INSERT`s) instead of one big atomic
   * one. Readers may briefly see a partially-rebuilt table during the
   * window. For the periodic in-crawl tick that drives sidebar
   * counters this is acceptable — momentary undercount for live
   * counters beats a 1–3 s UI freeze every 30 s. The post-crawl pass
   * still uses the atomic sync version for the final committed state.
   *
   * Runs are serialised per instance: because the pass yields between
   * definitions, two concurrent invocations (the 30 s in-crawl tick
   * still in flight when the post-crawl pass fires) would interleave —
   * one's DELETE wiping the other's half-written INSERTs, leaving
   * silently wrong issue counters. The chain makes the second caller
   * wait for the first instead.
   *
   * `onProgress` fires after each definition — the desktop writer
   * worker uses it to publish "n/total" into the freeze-watchdog op
   * slot so a long pass is observably progressing, not wedged.
   */
  async recomputeUrlsIssuesYielding(
    definitions: ReadonlyArray<readonly [string, string]>,
    onProgress?: (done: number, total: number) => void,
  ): Promise<void> {
    const run = this.issueRecomputeChain.then(() =>
      this.recomputeUrlsIssuesYieldingInner(definitions, onProgress),
    );
    // Keep the chain alive on failure — the next caller must still run.
    this.issueRecomputeChain = run.catch(() => undefined);
    return run;
  }

  private issueRecomputeChain: Promise<void> = Promise.resolve();

  private async recomputeUrlsIssuesYieldingInner(
    definitions: ReadonlyArray<readonly [string, string]>,
    onProgress?: (done: number, total: number) => void,
  ): Promise<void> {
    // Atomic truncate so getIssueCounts can never see "old + new" rows.
    this.runInTransaction(() => {
      this.db.exec('DELETE FROM urls_issues');
    });
    let done = 0;
    for (const [issueKey, where] of definitions) {
      // Phase 1 — READ. The heavy part of every definition is the
      // SELECT, and it runs here as a plain read transaction: no write
      // lock is taken, so the crawl's per-URL writes on the other
      // connection proceed while it scans. The single
      // `INSERT … SELECT` this replaces held the write lock for the
      // whole scan — 160 s per definition on a 62k-page project, during
      // which fetched pages queued unwritten for over four minutes.
      const ids = (
        this.db.prepare(`SELECT id FROM urls WHERE ${where}`).all() as { id: number }[]
      ).map((r) => r.id);
      await new Promise<void>((resolve) => setImmediate(resolve));
      // Phase 2 — WRITE, in short batches. Each transaction is a few
      // thousand indexed inserts (milliseconds), so a competing writer
      // waits far less than its `busy_timeout`.
      const insert = this.db.prepare(
        'INSERT OR IGNORE INTO urls_issues (url_id, issue_key) VALUES (?, ?)',
      );
      for (let i = 0; i < ids.length; i += ISSUE_WRITE_BATCH) {
        const slice = ids.slice(i, i + ISSUE_WRITE_BATCH);
        this.runInTransaction(() => {
          for (const id of slice) insert.run(id, issueKey);
        });
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
      done++;
      onProgress?.(done, definitions.length);
    }
    this.setMeta(ISSUE_VERSION_META_KEY, ISSUE_MATERIALISATION_VERSION);
  }

  /**
   * Fast lookup of materialised issue counts. Single SELECT … GROUP BY
   * — replaces the 130-statement loop the sidebar used to run. Only
   * keys present in `urls_issues` appear; callers default missing
   * keys to 0.
   */
  getIssueCounts(): Map<string, number> {
    const rows = this.db
      .prepare(
        `SELECT issue_key, COUNT(*) AS c
           FROM urls_issues
          GROUP BY issue_key`,
      )
      .all() as { issue_key: string; c: number }[];
    const out = new Map<string, number>();
    for (const r of rows) out.set(r.issue_key, r.c);
    return out;
  }

  /**
   * Detect paginated URL clusters with missing ordinals and flag them.
   *
   * Algorithm:
   *   1. Pull every internal HTML URL that participates in pagination
   *      — has either `pagination_next` or `pagination_prev` non-null.
   *   2. Extract a `(template, ordinal)` pair from each URL by stripping
   *      the page-number token and recording its integer value. Three
   *      patterns are recognised in priority order:
   *        a. `?page=<n>` / `?p=<n>` / `?pg=<n>` query param
   *        b. `/page/<n>/` or `/page/<n>` path segment
   *        c. `/<n>` trailing path component (only when ≥ 2 — too
   *           ambiguous otherwise; a literal `/2` could mean page 2
   *           or product 2, but in practice paginated trailing-number
   *           URLs always start at 2 because page 1 omits the number)
   *      URLs that don't match any pattern are skipped — they have
   *      pagination links but use an unknown URL scheme (cursor IDs,
   *      hash-only, JS state) and gap detection isn't possible.
   *   3. GROUP BY template, sort each group's ordinals ascending, and
   *      flag every member of a group whose ordinals contain a gap
   *      (`max - min + 1 != count` — accepts duplicates, requires
   *      density). Groups of size 1 are skipped.
   *   4. Bulk-update `urls.pagination_sequence_break` in a single
   *      transaction. Default 0 already set by the schema; we only
   *      need to write 1's.
   *
   * O(N) memory, O(N log N) time (per-template sort dominates).
   */
  recomputePaginationSequence(): void {
    const rows = this.db
      .prepare(
        `SELECT id, url
           FROM urls
          WHERE is_external = 0
            AND content_kind = 'html'
            AND (pagination_next IS NOT NULL OR pagination_prev IS NOT NULL)`,
      )
      .all() as { id: number; url: string }[];

    interface ParsedPage {
      id: number;
      template: string;
      ordinal: number;
    }
    const parsed: ParsedPage[] = [];
    for (const r of rows) {
      const ord = parsePaginationOrdinal(r.url);
      if (ord) parsed.push({ id: r.id, template: ord.template, ordinal: ord.ordinal });
    }

    // Group by template + walk for gaps.
    const groups = new Map<string, ParsedPage[]>();
    for (const p of parsed) {
      const arr = groups.get(p.template);
      if (arr) arr.push(p);
      else groups.set(p.template, [p]);
    }

    const flaggedIds: number[] = [];
    for (const arr of groups.values()) {
      if (arr.length < 2) continue;
      const ordinals = arr.map((p) => p.ordinal).sort((a, b) => a - b);
      const min = ordinals[0]!;
      const max = ordinals[ordinals.length - 1]!;
      const expected = max - min + 1;
      const distinct = new Set(ordinals).size;
      if (distinct < expected) {
        // At least one ordinal is missing in the [min,max] range.
        for (const p of arr) flaggedIds.push(p.id);
      }
    }

    this.runInTransaction(() => {
      this.db.exec('UPDATE urls SET pagination_sequence_break = 0 WHERE pagination_sequence_break = 1');
      if (flaggedIds.length === 0) return;
      const stmt = this.db.prepare(
        'UPDATE urls SET pagination_sequence_break = 1 WHERE id = ?',
      );
      for (const id of flaggedIds) stmt.run(id);
    });
  }

  /**
   * Persist the in-flight queue snapshot. Called by the crawler on a
   * fixed cadence (every 30 s by default) so a crash, OOM, or OS
   * reboot only loses up to that window. `seed_url` discriminates a
   * stale checkpoint from a different start URL the user may have
   * queued earlier in the same project.
   *
   * This used to truncate the table and re-insert every pending item on
   * every tick. That is O(pending) work on a fixed clock: at 200k
   * queued URLs it meant a 200k-row delete plus 200k inserts inside one
   * transaction, twice a minute, on the *same* writer connection the
   * crawler's per-URL `writeFetchedUrl` goes through — so every page
   * write queued behind it and the crawl loop stalled for tens of
   * seconds at a time.
   *
   * The crawler now ships a delta instead (`added` / `removed` since the
   * last tick), which is proportional to crawl throughput rather than to
   * queue depth — a few hundred rows per tick regardless of how big the
   * frontier gets. `replaceAll` requests the old truncate-then-insert
   * behaviour; the crawler uses it for the first tick of a run so the
   * table starts in a known state, and again after a failed write so a
   * dropped delta can't leave the checkpoint drifting from the live
   * queue. A plain array is still accepted for the CLI / older callers.
   */
  checkpointQueue(
    patch: ReadonlyArray<{ url: string; depth: number }> | QueueCheckpointPatch,
    seedUrl: string,
  ): void {
    // `Array.isArray` doesn't narrow a `readonly T[]` out of the union,
    // so state the legacy shape as an explicit predicate.
    const isItemList = (
      v: typeof patch,
    ): v is ReadonlyArray<{ url: string; depth: number }> => Array.isArray(v);
    const { replaceAll, added, removed }: QueueCheckpointPatch = isItemList(patch)
      ? { replaceAll: true, added: patch, removed: [] }
      : patch;
    const seed = seedUrl ?? '';
    this.runInTransaction(() => {
      if (replaceAll) this.db.exec('DELETE FROM crawl_queue');
      if (removed && removed.length > 0) {
        const del = this.db.prepare('DELETE FROM crawl_queue WHERE url = ?');
        for (const url of removed) del.run(url);
      }
      if (added && added.length > 0) {
        // OR REPLACE, not OR IGNORE: a URL re-enqueued at a shallower
        // depth has to overwrite the earlier row, otherwise a resumed
        // crawl would inherit the deeper value and cut the subtree off
        // against `maxDepth`.
        const ins = this.db.prepare(
          'INSERT OR REPLACE INTO crawl_queue (url, depth, seed_url) VALUES (?, ?, ?)',
        );
        for (const it of added) ins.run(it.url, it.depth, seed);
      }
    });
  }

  /** Read the pending queue snapshot back. Empty array when nothing
   * was checkpointed (i.e. previous crawl exited cleanly). */
  loadQueueCheckpoint(): { url: string; depth: number; seedUrl: string }[] {
    return this.db
      .prepare('SELECT url, depth, seed_url AS seedUrl FROM crawl_queue')
      .all() as { url: string; depth: number; seedUrl: string }[];
  }

  /** Wipe the checkpoint — called after a successful clean crawl
   * completion or when the user dismisses the resume prompt. */
  clearQueueCheckpoint(): void {
    this.db.exec('DELETE FROM crawl_queue');
  }

  /**
   * Detect pages whose hreflang JSON contains the same `lang` token
   * mapped to two different target URLs. Common cause: a CMS bug
   * where the language switcher emits both `<link hreflang="es" href="…/es/page-a">`
   * and `<link hreflang="es" href="…/es/page-b">` on the same page,
   * which makes search engines unable to pick a canonical regional
   * variant. Sets `urls.hreflang_inconsistent_lang = 1` for every
   * affected page.
   *
   * Implementation: pull the JSON column for every page that has any
   * hreflang entries; parse client-side; mark the row when any lang
   * appears twice with non-equal hrefs. Truncate-then-mark wrapped in
   * a transaction so the boolean is consistent.
   */
  recomputeHreflangInconsistent(): void {
    const rows = this.db
      .prepare(
        `SELECT id, hreflangs FROM urls
          WHERE is_external = 0
            AND content_kind = 'html'
            AND hreflangs IS NOT NULL
            AND hreflangs != ''
            AND hreflangs != '[]'`,
      )
      .all() as { id: number; hreflangs: string }[];

    const flagged: number[] = [];
    for (const r of rows) {
      let entries: { lang?: string; href?: string }[] = [];
      try {
        entries = JSON.parse(r.hreflangs) as { lang?: string; href?: string }[];
      } catch {
        continue;
      }
      const seen = new Map<string, string>();
      let inconsistent = false;
      for (const e of entries) {
        if (!e.lang || !e.href) continue;
        const key = e.lang.toLowerCase();
        const prev = seen.get(key);
        if (prev && prev !== e.href) {
          inconsistent = true;
          break;
        }
        if (!prev) seen.set(key, e.href);
      }
      if (inconsistent) flagged.push(r.id);
    }

    this.runInTransaction(() => {
      this.db.exec(
        'UPDATE urls SET hreflang_inconsistent_lang = 0 WHERE hreflang_inconsistent_lang = 1',
      );
      if (flagged.length === 0) return;
      const stmt = this.db.prepare(
        'UPDATE urls SET hreflang_inconsistent_lang = 1 WHERE id = ?',
      );
      for (const id of flagged) stmt.run(id);
    });
  }

  /** A crawl is about to add pages: stored inlinks no longer cover them. */
  markInlinksStale(): void {
    this.db.prepare('DELETE FROM project_meta WHERE key = ?').run(INLINKS_COMPUTED_META_KEY);
  }

  recomputeInlinks(): void {
    // One-pass aggregate via temp table: GROUP BY links.to_url once, then
    // join. The naive correlated-subquery form (UPDATE … = (SELECT COUNT…))
    // does N×M work and is ~minutes at 1M URLs.
    this.db.exec('BEGIN');
    try {
      this.db.exec('DROP TABLE IF EXISTS _inlink_counts');
      this.db.exec(`
        CREATE TEMP TABLE _inlink_counts AS
          SELECT to_url AS url, COUNT(*) AS c
          FROM links
          WHERE is_internal = 1
            -- A page linking to itself (a skip link, a logo on the home page)
            -- is not an inlink: it must not hide an orphan. The row stays in
            -- the links table; insertLinks marks it when it is written.
            AND is_self = 0
          GROUP BY to_url
      `);
      this.db.exec('CREATE INDEX _inlink_counts_url ON _inlink_counts(url)');
      this.db.exec(`
        UPDATE urls SET inlinks = COALESCE(
          (SELECT c FROM _inlink_counts WHERE _inlink_counts.url = urls.url),
          0
        )
      `);
      this.db.exec('DROP TABLE _inlink_counts');
      this.setMeta(INLINKS_COMPUTED_META_KEY, '1');
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  /**
   * Walk every redirect's `redirect_target` chain to its terminal URL,
   * detect cycles, and write `redirect_chain_length` / `redirect_final_url`
   * / `redirect_loop` for each redirect row.
   *
   * Algorithm:
   *   1. Snapshot `(url -> redirect_target)` into a Map (one DB scan).
   *   2. For every redirect row (status_code 3xx), walk the map; track a
   *      `visited` set so cycles produce `redirect_loop = 1` instead of
   *      looping forever.
   *
   * O(N) memory, O(N · avg_chain_depth) time. Chains tend to be 1–3 hops
   * in practice so the walk is cheap.
   */
  recomputeRedirectChains(): void {
    // Only chain hops are needed in memory — snapshotting the entire `urls`
    // table costs ~100 MB at 1M rows for no benefit. Pull just rows whose
    // `redirect_target` is non-null (i.e. actual hops in some chain).
    const allRows = this.db
      .prepare(
        'SELECT url, redirect_target FROM urls WHERE redirect_target IS NOT NULL',
      )
      .all() as { url: string; redirect_target: string | null }[];
    const targetByUrl = new Map<string, string | null>();
    for (const r of allRows) targetByUrl.set(r.url, r.redirect_target);

    const redirects = this.db
      .prepare(
        'SELECT id, url FROM urls WHERE status_code >= 300 AND status_code < 400',
      )
      .all() as { id: number; url: string }[];

    const upd = this.db.prepare(
      `UPDATE urls SET
         redirect_chain_length = ?,
         redirect_final_url = ?,
         redirect_loop = ?
       WHERE id = ?`,
    );

    this.db.exec('BEGIN');
    try {
      // Clear stale results first. This pass only UPDATEs rows that are
      // currently 3xx, so a URL that WAS a redirect (or a loop) but now
      // returns 200 on re-crawl kept its old redirect_loop / chain_length /
      // final_url — and `issues:redirect-loop` has no status gate, so the
      // fixed URL still showed up as a loop forever. Reset every non-3xx
      // row to the "no redirect" state before recomputing the live ones.
      this.db.exec(
        `UPDATE urls
            SET redirect_chain_length = 0,
                redirect_final_url = NULL,
                redirect_loop = 0
          WHERE (status_code < 300 OR status_code >= 400 OR status_code IS NULL)
            AND (redirect_chain_length != 0
                 OR redirect_final_url IS NOT NULL
                 OR redirect_loop != 0)`,
      );
      for (const row of redirects) {
        const visited = new Set<string>();
        let current: string | null = row.url;
        let chain = 0;
        let loop = 0;
        let finalUrl: string | null = null;
        // Hard cap so a pathological dataset can't run away even if the
        // visited-set guard somehow fails (e.g. URL canonicalisation slip).
        const HARD_LIMIT = 50;
        while (current && chain < HARD_LIMIT) {
          if (visited.has(current)) {
            loop = 1;
            break;
          }
          visited.add(current);
          const nextHop: string | null = targetByUrl.get(current) ?? null;
          if (!nextHop) {
            finalUrl = current;
            break;
          }
          chain++;
          current = nextHop;
        }
        upd.run(chain, finalUrl, loop, row.id);
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    this.recomputeCanonicalChains();
  }

  /**
   * Walk canonical chains the way `recomputeRedirectChains` walks
   * redirects. For every internal page the start point is the page itself;
   * for a 3xx row it is the redirect's terminal URL, so the Redirects tab
   * can show where the *combined* redirect → canonical path ends.
   *
   * Each hop follows the target's own canonical (`canonical_resolved`,
   * falling back to the raw `canonical`) until a page that canonicalises
   * to itself, has no canonical, or was not crawled. A cycle stops the walk
   * with `canonical_final_url = NULL`. Pages whose canonical is themselves
   * (or absent) get 0 / NULL.
   */
  recomputeCanonicalChains(): void {
    const canonicalByUrl = new Map<string, string>();
    const rows = this.db
      .prepare(
        `SELECT url, COALESCE(NULLIF(canonical_resolved, ''), canonical) AS target
           FROM urls
          WHERE is_external = 0
            AND COALESCE(NULLIF(canonical_resolved, ''), canonical) IS NOT NULL
            AND COALESCE(NULLIF(canonical_resolved, ''), canonical) != url`,
      )
      .all() as { url: string; target: string }[];
    for (const r of rows) canonicalByUrl.set(r.url, r.target);

    const starts = this.db
      .prepare(
        `SELECT id, url, redirect_final_url, status_code FROM urls
          WHERE is_external = 0
            AND (canonical_chain_length != 0 OR canonical_final_url IS NOT NULL
                 OR url IN (SELECT url FROM urls WHERE is_external = 0
                             AND COALESCE(NULLIF(canonical_resolved, ''), canonical) IS NOT NULL
                             AND COALESCE(NULLIF(canonical_resolved, ''), canonical) != url)
                 OR (status_code >= 300 AND status_code < 400 AND redirect_final_url IS NOT NULL))`,
      )
      .all() as {
      id: number;
      url: string;
      redirect_final_url: string | null;
      status_code: number | null;
    }[];
    const upd = this.db.prepare(
      'UPDATE urls SET canonical_chain_length = ?, canonical_final_url = ? WHERE id = ?',
    );
    const HARD_LIMIT = 50;
    this.db.exec('BEGIN');
    try {
      for (const row of starts) {
        const isRedirect =
          row.status_code !== null && row.status_code >= 300 && row.status_code < 400;
        let current: string | null = isRedirect ? row.redirect_final_url : row.url;
        const visited = new Set<string>();
        let hops = 0;
        let finalUrl: string | null = null;
        while (current && hops < HARD_LIMIT) {
          if (visited.has(current)) {
            finalUrl = null; // cycle
            break;
          }
          visited.add(current);
          const next = canonicalByUrl.get(current);
          if (!next) {
            finalUrl = hops > 0 ? current : null;
            break;
          }
          hops++;
          current = next;
        }
        upd.run(hops, finalUrl, row.id);
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  /**
   * Internal PageRank / "link score". Runs the classic iterative PageRank
   * over the internal link graph (`links.is_internal = 1`), then normalises
   * the stationary distribution so the most-linked page scores 100 and the
   * rest scale linearly down to 0. Written to `urls.link_score` (INTEGER).
   *
   * Model details:
   *  - Nodes = every internal URL (`is_external = 0`). Edges = unique
   *    (from → to) internal links; duplicate nav/footer links to the same
   *    target are collapsed so template chrome doesn't inflate the score.
   *  - Damping 0.85 (Google's original constant). Dangling nodes (no
   *    out-links) redistribute their mass uniformly, so equity is conserved.
   *  - Converges on L1 delta < 1e-6 or `iterations` cap, whichever first.
   *  - When the crawl has zero internal edges there is no equity to
   *    distribute, so every page is written 0 (not a misleading uniform 100).
   */
  recomputeLinkScore(
    opts: { damping?: number; iterations?: number } = {},
  ): { pages: number; iterations: number } {
    const damping = opts.damping ?? 0.85;
    const maxIterations = opts.iterations ?? 50;

    const nodeRows = this.db
      .prepare('SELECT id, url FROM urls WHERE is_external = 0')
      .all() as { id: number; url: string }[];
    const n = nodeRows.length;
    if (n === 0) return { pages: 0, iterations: 0 };

    const indexById = new Map<number, number>();
    const indexByUrl = new Map<string, number>();
    const idByIndex = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      const row = nodeRows[i]!;
      indexById.set(row.id, i);
      indexByUrl.set(row.url, i);
      idByIndex[i] = row.id;
    }

    // Build the unique-edge adjacency list. `SELECT DISTINCT` collapses
    // duplicate (from → to) links inside SQLite, so a page's repeated
    // nav/footer chrome links to the same target don't inflate its
    // out-degree — no per-source Set needed on the JS side. `to_url` is a
    // string, so map it back to a node index; links to external stubs (not
    // in `urls`) and self-loops are dropped.
    const outTargets: number[][] = Array.from({ length: n }, () => []);
    let edgeCount = 0;
    // Streamed, not `.all()`. This runs automatically at the end of every
    // crawl (`analyseLinkScore` defaults on), and materialising the whole
    // edge set first meant one `{source, to_url}` object per unique internal
    // link — each holding a distinct URL string — before a single edge was
    // consumed. On a large site that is multi-GB against Electron's 4 GB
    // heap cap, and an OOM here killed the writer worker, which then
    // escalated to the main process via the fallback in `runDbPassViaPool`.
    // Iterating keeps one row in the JS heap; SQLite does the DISTINCT
    // dedup in its own (disk-backed) temp B-tree.
    const edgeRows = this.db
      .prepare(
        'SELECT DISTINCT from_url_id AS source, to_url FROM links WHERE is_internal = 1',
      )
      .iterate() as Iterable<{ source: number; to_url: string }>;
    for (const e of edgeRows) {
      const si = indexById.get(e.source);
      if (si === undefined) continue;
      const ti = indexByUrl.get(e.to_url);
      if (ti === undefined || ti === si) continue;
      outTargets[si]!.push(ti);
      edgeCount++;
    }

    const upd = this.db.prepare('UPDATE urls SET link_score = ? WHERE id = ?');

    // No internal link graph → no equity signal. Zero the column so stale
    // scores from a previous crawl don't linger.
    if (edgeCount === 0) {
      this.db.exec('BEGIN');
      try {
        for (let i = 0; i < n; i++) upd.run(0, idByIndex[i]!);
        this.db.exec('COMMIT');
      } catch (err) {
        this.db.exec('ROLLBACK');
        throw err;
      }
      return { pages: n, iterations: 0 };
    }

    const outDeg = new Int32Array(n);
    for (let i = 0; i < n; i++) outDeg[i] = outTargets[i]!.length;

    let pr = new Float64Array(n);
    pr.fill(1 / n);
    let next = new Float64Array(n);
    const base = (1 - damping) / n;
    let iterationsRun = 0;
    for (let iter = 0; iter < maxIterations; iter++) {
      iterationsRun++;
      // Dangling nodes (no out-links) leak PageRank mass; redistribute it
      // uniformly so the total stays 1.
      let dangling = 0;
      for (let i = 0; i < n; i++) if (outDeg[i]! === 0) dangling += pr[i]!;
      const danglingShare = (damping * dangling) / n;
      for (let i = 0; i < n; i++) next[i] = base + danglingShare;
      for (let i = 0; i < n; i++) {
        const d = outDeg[i]!;
        if (d === 0) continue;
        const share = (damping * pr[i]!) / d;
        const targets = outTargets[i]!;
        for (let k = 0; k < d; k++) next[targets[k]!]! += share;
      }
      let diff = 0;
      for (let i = 0; i < n; i++) diff += Math.abs(next[i]! - pr[i]!);
      const tmp = pr;
      pr = next;
      next = tmp;
      if (diff < 1e-6) break;
    }

    let maxPr = 0;
    for (let i = 0; i < n; i++) if (pr[i]! > maxPr) maxPr = pr[i]!;
    const scale = maxPr > 0 ? 100 / maxPr : 0;

    this.db.exec('BEGIN');
    try {
      for (let i = 0; i < n; i++) {
        upd.run(Math.round(pr[i]! * scale), idByIndex[i]!);
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return { pages: n, iterations: iterationsRun };
  }

  /**
   * Cluster near-duplicate pages and write `cluster_id` / `cluster_size`
   * (and the best similarity found, `near_dup_similarity`) back to every
   * URL. Two independent passes feed one Union-Find:
   *
   *   1. **SimHash** (`thresholdBits`, 0–64; negative skips the pass) —
   *      near-identical copies. Each 64-bit hash is split into 4 × 16-bit
   *      bands; by pigeonhole any two hashes within ≤ 3 bits share a band,
   *      so only same-band pairs are compared.
   *   2. **MinHash** (`minSimilarityPct`, 1–100; 0 skips the pass) — pages
   *      whose main-content text is at least that similar, word for word.
   *      21 LSH bands of 3 slots surface candidate pairs (a 90%-similar
   *      pair collides in some band ~99% of the time); each candidate's
   *      similarity is then estimated from the full 64-slot signature
   *      (see shared-types/minhash.ts) and kept only above the threshold.
   *
   * Connected components are the clusters, numbered from 1 (0 means
   * "singleton" so the `cluster_id > 0` issue filter stays correct).
   * Buckets are capped at BUCKET_LIMIT so a flood of empty template pages
   * sharing one band value can't turn the pass quadratic.
   *
   * Memory: O(N) — the hashes plus 128 bytes of signature per page.
   *
   * `onlyIndexable=true` skips noindex / canonicalised / blocked-robots
   * pages — the duplicate report then surfaces only issues that actually
   * affect search visibility.
   */
  recomputeDuplicateClusters(
    thresholdBits: number,
    onlyIndexable: boolean,
    minSimilarityPct = 0,
  ): { clusters: number; clusteredUrls: number } {
    // Reset all clustering state first so a re-run with different
    // thresholds doesn't leave stale partitions behind.
    this.db.exec('UPDATE urls SET cluster_id = 0, cluster_size = 1 WHERE cluster_id != 0');
    this.db.exec('UPDATE urls SET near_dup_similarity = NULL WHERE near_dup_similarity IS NOT NULL');

    const useSimhash = thresholdBits >= 0 && thresholdBits <= 64;
    const useMinhash = minSimilarityPct > 0 && minSimilarityPct <= 100;
    if (!useSimhash && !useMinhash) return { clusters: 0, clusteredUrls: 0 };

    const indexClause = onlyIndexable ? "AND indexability = 'indexable'" : '';
    const rows = this.db
      .prepare(
        `SELECT id, simhash, minhash FROM urls
           WHERE is_external = 0 AND content_kind = 'html'
             AND (simhash IS NOT NULL OR minhash IS NOT NULL) ${indexClause}`,
      )
      .all() as { id: number; simhash: string | null; minhash: Uint8Array | null }[];

    if (rows.length < 2) return { clusters: 0, clusteredUrls: 0 };

    const N = rows.length;
    const ids = new Int32Array(N);
    const hashes: (bigint | null)[] = new Array<bigint | null>(N);
    const sigs: (Uint8Array | null)[] = new Array<Uint8Array | null>(N);
    for (let i = 0; i < N; i++) {
      const r = rows[i]!;
      ids[i] = r.id;
      hashes[i] = r.simhash ? BigInt('0x' + r.simhash) : null;
      sigs[i] = r.minhash && r.minhash.length === MINHASH_SLOTS * 2 ? r.minhash : null;
    }

    // Union-Find with path compression + union-by-rank.
    const parent = new Int32Array(N);
    const rank = new Int8Array(N);
    for (let i = 0; i < N; i++) parent[i] = i;
    const find = (x: number): number => {
      let root = x;
      while (parent[root] !== root) root = parent[root]!;
      // Path-compress.
      while (parent[x] !== root) {
        const next = parent[x]!;
        parent[x] = root;
        x = next;
      }
      return root;
    };
    const union = (a: number, b: number): void => {
      const ra = find(a);
      const rb = find(b);
      if (ra === rb) return;
      if (rank[ra]! < rank[rb]!) parent[ra] = rb;
      else if (rank[ra]! > rank[rb]!) parent[rb] = ra;
      else {
        parent[rb] = ra;
        rank[ra]!++;
      }
    };
    // Best similarity (0–1) each page reached against a cluster mate.
    const best = new Float64Array(N).fill(-1);
    const noteSimilarity = (a: number, b: number): void => {
      const sa = sigs[a];
      const sb = sigs[b];
      if (!sa || !sb) return;
      const s = minhashSimilarity(sa, sb);
      if (s > best[a]!) best[a] = s;
      if (s > best[b]!) best[b] = s;
    };

    // Hamming distance over 64-bit BigInt — popcount via Brian Kernighan.
    const hamming = (a: bigint, b: bigint): number => {
      let x = a ^ b;
      let c = 0;
      while (x !== 0n) {
        x &= x - 1n;
        c++;
      }
      return c;
    };

    const BUCKET_LIMIT = 5000;

    // ── Pass 1: SimHash ────────────────────────────────────────────────
    if (useSimhash) {
      for (let band = 0; band < 4; band++) {
        const shift = BigInt(band * 16);
        const mask = 0xffffn;
        const buckets = new Map<number, number[]>();
        for (let i = 0; i < N; i++) {
          const h = hashes[i];
          if (h === null || h === undefined) continue;
          const v = Number((h >> shift) & mask);
          let bucket = buckets.get(v);
          if (!bucket) {
            bucket = [];
            buckets.set(v, bucket);
          }
          if (bucket.length < BUCKET_LIMIT) bucket.push(i);
        }
        for (const bucket of buckets.values()) {
          if (bucket.length < 2) continue;
          for (let a = 0; a < bucket.length; a++) {
            const ia = bucket[a]!;
            for (let b = a + 1; b < bucket.length; b++) {
              const ib = bucket[b]!;
              // Skip pairs already in the same component — the same pair
              // shows up again in the other bands and the DSU find is cheap.
              if (find(ia) === find(ib)) continue;
              if (hamming(hashes[ia]!, hashes[ib]!) <= thresholdBits) {
                union(ia, ib);
                noteSimilarity(ia, ib);
              }
            }
          }
        }
      }
    }

    // ── Pass 2: MinHash similarity ─────────────────────────────────────
    if (useMinhash) {
      const threshold = minSimilarityPct / 100;
      for (let band = 0; band < MINHASH_BANDS; band++) {
        const first = band * MINHASH_BAND_ROWS;
        const buckets = new Map<number, number[]>();
        for (let i = 0; i < N; i++) {
          const sig = sigs[i];
          if (!sig) continue;
          // Three 16-bit slots → one exact 48-bit key.
          const key =
            minhashSlot(sig, first) +
            minhashSlot(sig, first + 1) * 0x10000 +
            minhashSlot(sig, first + 2) * 0x100000000;
          let bucket = buckets.get(key);
          if (!bucket) {
            bucket = [];
            buckets.set(key, bucket);
          }
          if (bucket.length < BUCKET_LIMIT) bucket.push(i);
        }
        for (const bucket of buckets.values()) {
          if (bucket.length < 2) continue;
          for (let a = 0; a < bucket.length; a++) {
            const ia = bucket[a]!;
            for (let b = a + 1; b < bucket.length; b++) {
              const ib = bucket[b]!;
              // Already clustered and both sides have a similarity on
              // record: nothing left to learn from this pair. Keeps a
              // flood of identical template pages linear per band.
              if (find(ia) === find(ib) && best[ia]! >= threshold && best[ib]! >= threshold) continue;
              const s = minhashSimilarity(sigs[ia]!, sigs[ib]!);
              if (s < threshold) continue;
              union(ia, ib);
              if (s > best[ia]!) best[ia] = s;
              if (s > best[ib]!) best[ib] = s;
            }
          }
        }
      }
    }

    // Materialise clusters: assign sequential cluster IDs starting at 1
    // (0 is reserved for "singleton"). Members of a singleton component
    // keep cluster_id = 0 so the `cluster_id > 0` filter does the right
    // thing in the issue WHERE clause.
    const rootToCluster = new Map<number, number>();
    const clusterSize = new Map<number, number>();
    for (let i = 0; i < N; i++) {
      const root = find(i);
      clusterSize.set(root, (clusterSize.get(root) ?? 0) + 1);
    }
    let nextClusterId = 1;
    let clusteredUrls = 0;
    for (const [root, size] of clusterSize) {
      if (size > 1) {
        rootToCluster.set(root, nextClusterId++);
        clusteredUrls += size;
      }
    }

    const upd = this.db.prepare(
      'UPDATE urls SET cluster_id = ?, cluster_size = ?, near_dup_similarity = ? WHERE id = ?',
    );
    this.db.exec('BEGIN');
    try {
      for (let i = 0; i < N; i++) {
        const root = find(i);
        const cid = rootToCluster.get(root);
        if (cid !== undefined) {
          const sim = best[i]! >= 0 ? Math.round(best[i]! * 100) : null;
          upd.run(cid, clusterSize.get(root)!, sim, ids[i]!);
        }
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    return { clusters: rootToCluster.size, clusteredUrls };
  }

  /**
   * V2 Faz 14 #5 — Template / boilerplate detection.
   *
   * Memory-bounded post-crawl pass that samples up to `sampleSize` pages
   * (default 2000), extracts plain text from each stored body, generates
   * fixed-length word shingles (default 5-word window), hashes them with
   * FNV-1a 32-bit, and tracks per-shingle page coverage. Shingles
   * appearing on more than `pageThresholdPct` of the sample (default
   * 30%) are flagged as "boilerplate" — repeated chrome (nav, footer,
   * sidebar copy) that bleeds into every page. Each sampled page gets
   * a `boilerplate_coverage` percentage (0-100) = ratio of its unique
   * shingles that are boilerplate. Pages with no body snapshot stay
   * NULL.
   *
   * Why sampling instead of full-crawl pass: at 100K URLs × 50KB body
   * × 100 unique 5-word shingles, a full pass needs ~5GB of working
   * memory for the shingle→pageSet inverted index. Sampling 2K bodies
   * keeps the shingle index under ~60MB while still surfacing the same
   * boilerplate (templated chrome doesn't change between page 2000 and
   * page 100000). Bodies themselves are streamed in small batches with
   * a per-body SUBSTR cap (see Phase 1) so raw HTML never accumulates
   * in the JS heap — the sampled-index budget above is the whole cost.
   *
   * Pages with < shingleSize words contribute nothing (no shingles
   * generated) and get coverage = 0.
   */
  recomputeBoilerplateCoverage(
    opts: {
      sampleSize?: number;
      shingleSize?: number;
      pageThresholdPct?: number;
    } = {},
  ): {
    sampled: number;
    boilerplateShingles: number;
    pagesAboveHighThreshold: number;
  } {
    const sampleSize = Math.max(1, Math.min(20_000, opts.sampleSize ?? 2000));
    const shingleSize = Math.max(2, Math.min(10, opts.shingleSize ?? 5));
    const pageThresholdPct = Math.max(
      5,
      Math.min(80, opts.pageThresholdPct ?? 30),
    );

    // FNV-1a 32-bit hash — compact, fast, decent distribution for
    // text shingles. Returned as unsigned via `>>> 0`.
    const fnv1a32 = (s: string): number => {
      let h = 0x811c9dc5;
      for (let i = 0; i < s.length; i++) {
        h = (h ^ s.charCodeAt(i)) >>> 0;
        h = Math.imul(h, 0x01000193) >>> 0;
      }
      return h;
    };

    // Rough HTML-to-text — strips `<script>` / `<style>` blocks, then
    // every remaining tag, then named entities, collapses whitespace,
    // lowercases. We don't bother with a full cheerio parse because the
    // boilerplate-detection signal is robust to noise (repeated
    // navigation copy is repeated whether we get tags right or not),
    // and the 2K-page pass needs to be fast.
    const stripHtml = (html: string): string =>
      html
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
        // Unterminated trailing block. Bodies arrive truncated (the
        // crawler's 1 MB snapshot cap, plus the SUBSTR cap below), so the
        // cut routinely lands inside a <script>. The paired patterns above
        // need a closing tag to match, so without this the whole minified
        // bundle survives tag-stripping and becomes "text" — on a real
        // crawl that turned 400 words of prose into 8,300 JS tokens, and
        // since those tokens are near-identical across pages every shingle
        // looked like boilerplate and coverage pinned at 100% site-wide.
        .replace(/<(?:script|style|noscript)\b[\s\S]*$/i, ' ')
        .replace(/<!--[\s\S]*?-->/g, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&[#a-z0-9]+;/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();

    const shingleHashes = (text: string): Set<number> => {
      const words = text.split(' ').filter((w) => w.length > 0);
      const out = new Set<number>();
      if (words.length < shingleSize) return out;
      for (let i = 0; i + shingleSize <= words.length; i++) {
        out.add(fnv1a32(words.slice(i, i + shingleSize).join(' ')));
      }
      return out;
    };

    // Phase 1 — collect per-page shingle sets + shingle→pageCount map.
    // We hold one Set<number> per sampled page; each Set has ~100-2000
    // entries depending on body length. Memory budget: 2000 pages ×
    // 1000 shingles × ~30 bytes ≈ 60MB worst case.
    const pageShingles = new Map<number, Set<number>>();
    const shingleCounts = new Map<number, number>();

    // Bodies are read in small keyset-paginated batches, each body
    // capped via SUBSTR, then shingled and dropped before the next
    // batch loads. The previous single `.all(sampleSize)` materialised
    // every sampled body at once — with 1 MB snapshot caps that's up
    // to 2 GB of JS strings (4 GB the moment a body contains one
    // non-Latin-1 char and V8 switches to two-byte strings), which
    // blew Electron's hard 4 GB pointer-compression heap ceiling and
    // crashed the app post-crawl. Peak is now ~BATCH × cap ≈ 25 MB.
    //
    // The cap matches the crawler's 1 MB body-snapshot ceiling, so a
    // stored body is read whole and the shingle set covers the real
    // page rather than its first third. An earlier 200K cap looked
    // safer but skewed the result badly: it cut deep inside the inline
    // JS most pages carry, and everything after that cut is unique
    // *content*, so pages lost their distinguishing shingles while
    // keeping the shared chrome — coverage collapsed to 100% for every
    // sampled page. Peak heap stays bounded by BATCH × cap ≈ 64 MB,
    // versus the ~2 GB the pre-batching `.all(sampleSize)` reached.
    const BATCH = 64;
    const BODY_CHAR_CAP = 1_048_576;
    // Bodies are compressed BLOBs (see `BodyCodec`), so the character cap is
    // applied after decompression rather than with SQL SUBSTR.
    const pickBatch = this.db.prepare(
      `SELECT u.id AS id, us.body AS body
         FROM urls u
         JOIN url_sources us ON us.url_id = u.id
        WHERE u.id > ?
          AND u.is_external = 0
          AND u.content_kind = 'html'
          AND us.body IS NOT NULL
          AND LENGTH(us.body) > 0
        ORDER BY u.id
        LIMIT ?`,
    );
    let lastId = 0;
    let remaining = sampleSize;
    while (remaining > 0) {
      const batch = pickBatch.all(lastId, Math.min(BATCH, remaining)) as {
        id: number;
        body: string | Uint8Array;
      }[];
      if (batch.length === 0) break;
      for (const row of batch) {
        const body = (this.bodies.unpack(row.body) ?? '').slice(0, BODY_CHAR_CAP);
        const shingles = shingleHashes(stripHtml(body));
        pageShingles.set(row.id, shingles);
        for (const h of shingles) {
          shingleCounts.set(h, (shingleCounts.get(h) ?? 0) + 1);
        }
        lastId = row.id;
      }
      remaining -= batch.length;
    }

    // Phase 2 — identify boilerplate shingles (appear on more than
    // pageThresholdPct% of sampled pages, AND on at least 2 pages so
    // a single-page crawl never flags itself).
    const totalSampled = pageShingles.size;
    const minPages = Math.max(2, Math.ceil((totalSampled * pageThresholdPct) / 100));
    const boilerplateSet = new Set<number>();
    for (const [h, n] of shingleCounts) {
      if (n >= minPages) boilerplateSet.add(h);
    }

    // Phase 3 — write per-page coverage. Wipe stale values from prior
    // runs first so pages that dropped out of the sample (because the
    // crawl grew and bumped them off the LIMIT) don't keep a stale
    // coverage from an older state.
    const update = this.db.prepare(
      'UPDATE urls SET boilerplate_coverage = ? WHERE id = ?',
    );
    const wipe = this.db.prepare(
      "UPDATE urls SET boilerplate_coverage = NULL WHERE is_external = 0 AND content_kind = 'html'",
    );
    let pagesAboveHighThreshold = 0;
    this.db.exec('BEGIN');
    try {
      wipe.run();
      for (const [urlId, shingles] of pageShingles) {
        if (shingles.size === 0) {
          update.run(0, urlId);
          continue;
        }
        let boilerCount = 0;
        for (const h of shingles) if (boilerplateSet.has(h)) boilerCount++;
        const coverage = Math.round((boilerCount / shingles.size) * 100);
        if (coverage >= 50) pagesAboveHighThreshold++;
        update.run(coverage, urlId);
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    return {
      sampled: totalSampled,
      boilerplateShingles: boilerplateSet.size,
      pagesAboveHighThreshold,
    };
  }

  /**
   * V2 Faz 15 — performance budget pass. Stamps `urls.budget_status`
   * for every internal 200 HTML page with a bitmask of which configured
   * ceilings it blew through:
   *   1 = response time (TTFB proxy) > maxResponseMs
   *   2 = HTML transfer size > maxPageBytes
   *   4 = LCP > maxLcpMs   (from PageSpeed lab data, if present)
   *   8 = CLS > maxCls     (from PageSpeed data, if present)
   * A threshold of 0 disables that individual check. LCP/CLS use the
   * worst (MAX) value across whatever PageSpeed strategies were run for
   * the URL — a page over budget on mobile OR desktop is flagged. Pages
   * with no PageSpeed data simply never light those bits.
   *
   * Returns the number of pages evaluated and how many exceeded budget.
   * When the budget is disabled the column is wiped to NULL so a stale
   * verdict from a prior crawl doesn't linger.
   */
  recomputeBudgetViolations(
    budget: PerformanceBudgetConfig,
  ): { evaluated: number; overBudget: number } {
    // Only rows that hold a verdict: without the last condition this
    // rewrote every HTML row after every crawl, budget on or off.
    const wipe = this.db.prepare(
      `UPDATE urls SET budget_status = NULL
        WHERE is_external = 0 AND content_kind = 'html' AND budget_status IS NOT NULL`,
    );
    if (!budget.enabled) {
      this.db.exec('BEGIN');
      try {
        wipe.run();
        this.db.exec('COMMIT');
      } catch (err) {
        this.db.exec('ROLLBACK');
        throw err;
      }
      return { evaluated: 0, overBudget: 0 };
    }

    // A `> 0` threshold means "check enabled". The CASE arms short-
    // circuit on a 0 threshold so the bit is never set. NULL metric
    // comparisons evaluate to NULL → ELSE 0, so un-measured pages
    // (no response time / no PageSpeed) don't false-flag.
    const update = this.db.prepare(`
      UPDATE urls SET budget_status =
          (CASE WHEN :maxResp  > 0 AND response_time_ms IS NOT NULL
                 AND response_time_ms > :maxResp  THEN 1 ELSE 0 END)
        + (CASE WHEN :maxBytes > 0 AND content_length IS NOT NULL
                 AND content_length   > :maxBytes THEN 2 ELSE 0 END)
        + (CASE WHEN :maxLcp   > 0 AND (
                 SELECT MAX(p.lcp) FROM pagespeed_results p
                  WHERE p.url = urls.url AND p.status = 'ok'
               ) > :maxLcp THEN 4 ELSE 0 END)
        + (CASE WHEN :maxCls   > 0 AND (
                 SELECT MAX(p.cls) FROM pagespeed_results p
                  WHERE p.url = urls.url AND p.status = 'ok'
               ) > :maxCls THEN 8 ELSE 0 END)
      WHERE is_external = 0 AND content_kind = 'html' AND status_code = 200
    `);

    this.db.exec('BEGIN');
    try {
      wipe.run();
      update.run({
        maxResp: budget.maxResponseMs,
        maxBytes: budget.maxPageBytes,
        maxLcp: budget.maxLcpMs,
        maxCls: budget.maxCls,
      });
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    const evaluated = (
      this.db
        .prepare(
          'SELECT COUNT(*) AS n FROM urls WHERE budget_status IS NOT NULL',
        )
        .get() as { n: number }
    ).n;
    const overBudget = (
      this.db
        .prepare(
          'SELECT COUNT(*) AS n FROM urls WHERE budget_status IS NOT NULL AND budget_status > 0',
        )
        .get() as { n: number }
    ).n;
    return { evaluated, overBudget };
  }

  /**
   * Page through near-duplicate clusters for the dedicated Duplicates tab.
   * Members are returned grouped: ORDER BY cluster_size DESC, cluster_id,
   * then by URL within the cluster. Singletons (cluster_id=0) are excluded.
   */
  listDuplicateClusters(offset: number, limit: number): DuplicateClusterRow[] {
    const rows = this.db
      .prepare(
        `SELECT u.id, u.url, u.status_code, u.indexability, u.title, u.word_count,
                u.inlinks, u.cluster_id, u.cluster_size, u.simhash
           FROM urls u
          WHERE u.is_external = 0 AND u.content_kind = 'html'
            AND u.cluster_id > 0
          ORDER BY u.cluster_size DESC, u.cluster_id ASC, u.url ASC
          LIMIT ? OFFSET ?`,
      )
      .all(limit, offset) as {
      id: number;
      url: string;
      status_code: number | null;
      indexability: Indexability;
      title: string | null;
      word_count: number | null;
      inlinks: number;
      cluster_id: number;
      cluster_size: number;
      simhash: string | null;
    }[];

    // Cluster representative = first URL alphabetically per cluster_id.
    // Reps are not stored explicitly; derive on the fly so the column
    // remains accurate after re-clustering.
    const reps = new Map<number, string>();
    for (const r of rows) {
      const existing = reps.get(r.cluster_id);
      if (existing === undefined || r.url < existing) reps.set(r.cluster_id, r.url);
    }
    const repHashes = new Map<number, string>();
    if (reps.size > 0) {
      const repList = Array.from(reps.values());
      const placeholders = repList.map(() => '?').join(',');
      const repRows = this.db
        .prepare(`SELECT url, simhash FROM urls WHERE url IN (${placeholders})`)
        .all(...repList) as { url: string; simhash: string | null }[];
      const urlToHash = new Map(repRows.map((r) => [r.url, r.simhash]));
      for (const [cid, url] of reps) {
        const h = urlToHash.get(url);
        if (h) repHashes.set(cid, h);
      }
    }

    const popcount = (x: bigint): number => {
      let c = 0;
      while (x !== 0n) {
        x &= x - 1n;
        c++;
      }
      return c;
    };

    return rows.map((r) => {
      let hammingFromRep = 0;
      const repHash = repHashes.get(r.cluster_id);
      if (repHash && r.simhash && repHash !== r.simhash) {
        hammingFromRep = popcount(BigInt('0x' + repHash) ^ BigInt('0x' + r.simhash));
      }
      return {
        urlId: r.id,
        url: r.url,
        statusCode: r.status_code,
        indexability: r.indexability,
        title: r.title,
        wordCount: r.word_count,
        inlinks: r.inlinks,
        clusterId: r.cluster_id,
        clusterSize: r.cluster_size,
        simhash: r.simhash,
        hammingFromRep,
      };
    });
  }


  /**
   * Returns OTHER URLs in the same near-duplicate cluster as `urlId`.
   * Powers the URL Details panel's "Duplicates" sub-tab — the user
   * selects a URL and immediately sees which other pages SimHash + LSH
   * grouped with it. Excludes the URL itself; sorted by hamming distance
   * from the queried URL ascending (closest matches first), then URL
   * alphabetically. Singleton clusters (cluster_id=0) return [].
   */
  urlClusterMembers(urlId: number): Array<{
    url: string;
    statusCode: number | null;
    indexability: Indexability;
    title: string | null;
    wordCount: number | null;
    inlinks: number;
    hammingDistance: number;
    similarity: number | null;
  }> {
    const self = this.db
      .prepare('SELECT cluster_id, simhash, minhash FROM urls WHERE id = ?')
      .get(urlId) as
      | { cluster_id: number | null; simhash: string | null; minhash: Uint8Array | null }
      | undefined;
    if (!self || !self.cluster_id || self.cluster_id <= 0) return [];

    const rows = this.db
      .prepare(
        `SELECT id, url, status_code, indexability, title, word_count, inlinks, simhash, minhash
           FROM urls
          WHERE cluster_id = ? AND cluster_id > 0 AND id != ?
          ORDER BY url ASC`,
      )
      .all(self.cluster_id, urlId) as Array<{
      id: number;
      url: string;
      status_code: number | null;
      indexability: Indexability;
      title: string | null;
      word_count: number | null;
      inlinks: number;
      simhash: string | null;
      minhash: Uint8Array | null;
    }>;

    const popcount = (x: bigint): number => {
      let c = 0;
      while (x !== 0n) {
        x &= x - 1n;
        c++;
      }
      return c;
    };

    const selfBig = self.simhash ? BigInt('0x' + self.simhash) : null;
    return rows
      .map((r) => ({
        url: r.url,
        statusCode: r.status_code,
        indexability: r.indexability,
        title: r.title,
        wordCount: r.word_count,
        inlinks: r.inlinks,
        hammingDistance:
          selfBig !== null && r.simhash ? popcount(selfBig ^ BigInt('0x' + r.simhash)) : 0,
        similarity:
          self.minhash && r.minhash
            ? Math.round(minhashSimilarity(self.minhash, r.minhash) * 100)
            : null,
      }))
      .sort((a, b) => a.hammingDistance - b.hammingDistance || a.url.localeCompare(b.url));
  }

  countDuplicateClusterMembers(): number {
    return (
      this.db
        .prepare(
          `SELECT COUNT(*) AS c FROM urls
            WHERE is_external = 0 AND content_kind = 'html' AND cluster_id > 0`,
        )
        .get() as { c: number }
    ).c;
  }

  /**
   * Post-crawl hreflang validation. For every page that declares one or
   * more `<link rel="alternate" hreflang>` entries we compute four flags
   * and write them back to dedicated columns:
   *
   *   - `hreflang_invalid_count`         — entries whose `lang` token is
   *     not a valid BCP-47 subtag (or `x-default`). Common bugs: spaces,
   *     uppercase, missing region for `*-` formats, country instead of
   *     language, etc.
   *   - `hreflang_self_ref_missing` (0/1) — page does not list its own
   *     URL as one of the hreflang alternates. Google MUST-have.
   *   - `hreflang_reciprocity_missing`   — count of declared targets that
   *     do NOT list this page back. (Computed against the in-crawl
   *     hreflang graph; pages we never crawled are skipped, not counted
   *     as missing — partial crawls would otherwise be all-red.)
   *   - `hreflang_target_issues`         — count of declared targets that
   *     resolve to a crawled URL with non-200 status, noindex, or that
   *     canonicalises to a different URL. Aggregated for a single
   *     "Hreflang Target Issues" filter.
   *
   * Cost: O(N · avg_hreflang_count) parse + map lookups. ~2-5 s at 100K
   * URLs with hreflang on 5% of pages.
   */
  recomputeHreflangAnalysis(): void {
    // Reset the four columns first so re-runs don't leave stale flags.
    this.db.exec(
      `UPDATE urls
         SET hreflang_invalid_count = 0,
             hreflang_self_ref_missing = 0,
             hreflang_reciprocity_missing = 0,
             hreflang_target_issues = 0,
             hreflang_unlinked = 0,
             hreflang_self_only = 0,
             hreflang_lang_mismatch = 0
       WHERE is_external = 0 AND content_kind = 'html'`,
    );

    interface HreflangRow {
      id: number;
      url: string;
      hreflangs: string | null;
      hreflang_count: number;
      lang: string | null;
    }
    const rows = this.db
      .prepare(
        `SELECT id, url, hreflangs, hreflang_count, lang FROM urls
          WHERE is_external = 0 AND content_kind = 'html'
            AND hreflang_count > 0 AND hreflangs IS NOT NULL`,
      )
      .all() as unknown as HreflangRow[];

    if (rows.length === 0) return;

    interface ParsedEntry {
      lang: string;
      href: string;
      langValid: boolean;
    }
    const declarationsByPage = new Map<string, ParsedEntry[]>();
    const allTargets = new Set<string>();
    for (const r of rows) {
      let parsed: { lang?: unknown; href?: unknown }[];
      try {
        const j = JSON.parse(r.hreflangs ?? '[]') as unknown;
        parsed = Array.isArray(j) ? (j as { lang?: unknown; href?: unknown }[]) : [];
      } catch {
        parsed = [];
      }
      const entries: ParsedEntry[] = [];
      for (const e of parsed) {
        const lang = typeof e.lang === 'string' ? e.lang : '';
        const href = typeof e.href === 'string' ? e.href : '';
        if (!lang || !href) continue;
        entries.push({ lang, href, langValid: isValidHreflangCode(lang) });
        allTargets.add(href);
      }
      declarationsByPage.set(r.url, entries);
    }

    // Snapshot status / indexability / canonical for every URL referenced
    // as a hreflang target — single batched query keeps the cost O(T).
    interface TargetMeta {
      status: number | null;
      indexability: Indexability;
      canonical: string | null;
      inlinks: number;
    }
    const targetMeta = new Map<string, TargetMeta>();
    if (allTargets.size > 0) {
      // Chunk to stay under SQLite's 999-parameter default limit.
      const CHUNK = 800;
      const list = Array.from(allTargets);
      for (let i = 0; i < list.length; i += CHUNK) {
        const slice = list.slice(i, i + CHUNK);
        const placeholders = slice.map(() => '?').join(',');
        const metaRows = this.db
          .prepare(
            `SELECT url, status_code, indexability, inlinks,
                    ${CANONICAL_CMP} AS canonical FROM urls
              WHERE url IN (${placeholders})`,
          )
          .all(...slice) as {
          url: string;
          status_code: number | null;
          indexability: Indexability;
          canonical: string | null;
          inlinks: number;
        }[];
        for (const m of metaRows) {
          targetMeta.set(m.url, {
            status: m.status_code,
            indexability: m.indexability,
            canonical: m.canonical,
            inlinks: m.inlinks ?? 0,
          });
        }
      }
    }

    // Build a quick reverse-lookup: for each page, which URLs declare a
    // hreflang to it? Used for reciprocity. We're constructing a multi-
    // set so a target hit by 3 pages records all 3 sources.
    const declaredBy = new Map<string, Set<string>>();
    for (const [src, entries] of declarationsByPage) {
      for (const e of entries) {
        let set = declaredBy.get(e.href);
        if (!set) {
          set = new Set<string>();
          declaredBy.set(e.href, set);
        }
        set.add(src);
      }
    }

    const upd = this.db.prepare(
      `UPDATE urls SET
         hreflang_invalid_count = ?,
         hreflang_self_ref_missing = ?,
         hreflang_reciprocity_missing = ?,
         hreflang_target_issues = ?,
         hreflang_unlinked = ?,
         hreflang_self_only = ?,
         hreflang_lang_mismatch = ?
       WHERE id = ?`,
    );

    this.db.exec('BEGIN');
    try {
      for (const r of rows) {
        const entries = declarationsByPage.get(r.url) ?? [];
        let invalidCount = 0;
        let selfRef = false;
        let reciprocityMissing = 0;
        let targetIssues = 0;
        let unlinked = 0;
        for (const e of entries) {
          if (!e.langValid) invalidCount++;
          if (e.href === r.url) selfRef = true;
          const meta = targetMeta.get(e.href);
          // Bot protection answered for the target: nothing is known about
          // it, so it is neither a broken alternate nor a missing return link.
          if (meta?.indexability === 'unknown:bot-blocked') continue;
          // x-default is meant for a language selector or an auto-redirecting
          // home page (Google's own example). A 3xx there is the design, and a
          // redirect carries no hreflang back — found live as the one "issue"
          // on all 58 locale home pages of a large multilingual site.
          const xDefaultRedirect =
            e.lang.toLowerCase() === 'x-default' &&
            meta !== undefined &&
            meta.status !== null &&
            meta.status >= 300 &&
            meta.status < 400;
          // Reciprocity — only score targets we actually crawled. Targets
          // outside the crawl scope can't be checked, and counting them
          // as missing would punish partial / scoped crawls.
          if (meta && e.href !== r.url && !xDefaultRedirect) {
            const back = declaredBy.get(r.url);
            if (!back || !back.has(e.href)) reciprocityMissing++;
          }
          // Target issues: non-200, noindex, or canonicalised away.
          if (meta) {
            const badStatus =
              !xDefaultRedirect &&
              (meta.status === null || meta.status < 200 || meta.status >= 300);
            const isNoindex = meta.indexability === 'non-indexable:noindex';
            const isCanonAway =
              meta.canonical !== null &&
              meta.canonical !== '' &&
              meta.canonical !== e.href;
            if (badStatus || isNoindex || isCanonAway) targetIssues++;
            // Unlinked: crawled, but no page links to it — only the
            // annotation reaches the alternate, so bots may never fetch it.
            if (e.href !== r.url && meta.inlinks === 0) unlinked++;
          }
        }
        upd.run(
          invalidCount,
          selfRef ? 0 : 1,
          reciprocityMissing,
          targetIssues,
          unlinked,
          // Self Reference Only: annotations exist, but every one of them
          // points back at this page — the "cluster" has no alternates.
          entries.length > 0 && entries.every((e) => e.href === r.url) ? 1 : 0,
          hreflangLangMismatch(entries, r.url, r.lang) ? 1 : 0,
          r.id,
        );
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  /**
   * Replace any previously-discovered sitemap entries with `entries`.
   * Bulk-inserted in chunks; on URL-level conflicts (same `<loc>` listed
   * by multiple sitemaps) the first one wins.
   */
  setSitemapUrls(
    entries: ReadonlyArray<{
      url: string;
      lastmod: string | null;
      priority: number | null;
      changefreq: string | null;
      source: string;
    }>,
  ): void {
    this.db.exec('BEGIN');
    try {
      this.db.exec('DELETE FROM sitemap_urls');
      if (entries.length > 0) {
        const CHUNK = 200;
        for (let i = 0; i < entries.length; i += CHUNK) {
          const slice = entries.slice(i, i + CHUNK);
          const placeholders = slice.map(() => '(?, ?, ?, ?, ?)').join(',');
          const args: (string | number | null)[] = [];
          for (const e of slice) {
            args.push(e.url, e.lastmod, e.priority, e.changefreq, e.source);
          }
          this.db
            .prepare(
              `INSERT INTO sitemap_urls (url, lastmod, priority, changefreq, source_sitemap)
               VALUES ${placeholders}
               ON CONFLICT(url) DO NOTHING`,
            )
            .run(...args);
        }
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  countSitemapUrls(): number {
    return (this.db.prepare('SELECT COUNT(*) AS c FROM sitemap_urls').get() as { c: number }).c;
  }

  /**
   * Aggregate internal HTML URLs by their leading-N path segments.
   *
   * Examples (depth = 1):
   *   `/blog/post-a`, `/blog/post-b` → `{ "/blog": 2 }`
   *   `/`, `/about`                  → `{ "/": 1, "/about": 1 }`
   *
   * Examples (depth = 2):
   *   `/blog/2024/foo`, `/blog/2024/bar`, `/blog/2025/x`
   *     → `{ "/blog/2024": 2, "/blog/2025": 1 }`
   *
   * Aggregated client-side from the URL strings rather than via heavy SQL
   * substring acrobatics — for 100K URLs this is well under 100 ms. Keeps
   * the SQL legible and forward-compatible if we later want to mix in
   * per-directory metrics (avg word count, avg response time).
   */
  getPagesPerDirectory(
    opts: { depth?: number; limit?: number } = {},
  ): { directory: string; count: number }[] {
    const targetDepth = Math.max(1, Math.min(10, opts.depth ?? 1));
    const limit = Math.max(1, Math.min(2000, opts.limit ?? 500));
    const rows = this.db
      .prepare(
        "SELECT url FROM urls WHERE is_external = 0 AND content_kind = 'html'",
      )
      .all() as { url: string }[];
    const counts = new Map<string, number>();
    for (const r of rows) {
      try {
        const u = new URL(r.url);
        const segments = u.pathname.split('/').filter((s) => s.length > 0);
        const taken = segments.slice(0, targetDepth);
        const dir = taken.length > 0 ? '/' + taken.join('/') : '/';
        counts.set(dir, (counts.get(dir) ?? 0) + 1);
      } catch {
        // skip unparseable URL — already a separate issue category
      }
    }
    return [...counts.entries()]
      .map(([directory, count]) => ({ directory, count }))
      .sort((a, b) => b.count - a.count || a.directory.localeCompare(b.directory))
      .slice(0, limit);
  }

  /**
   * V2 Faz 14 — Sitemap priority / changefreq inconsistency report.
   * Surfaces sitemap-declared high-priority URLs whose actual crawl
   * outcome contradicts that priority: page returned 4xx/5xx, was
   * marked noindex, was canonicalised to another URL, redirected, or
   * never reached. A `priority` ≥ `priorityThreshold` (default 0.8 —
   * the "important page" floor most sitemap generators use) combined
   * with a quality issue means the sitemap is misleading search
   * engines. Also surfaces the changefreq mismatch when present
   * (e.g. `daily` declared on a page whose `lastmod` is months old —
   * a soft signal that the sitemap generator is stale).
   */
  getSitemapPriorityMismatch(
    opts: { priorityThreshold?: number; limit?: number } = {},
  ): {
    url: string;
    declaredPriority: number;
    declaredChangefreq: string | null;
    declaredLastmod: string | null;
    sourceSitemap: string;
    actualStatusCode: number | null;
    actualIndexability: string | null;
    issue:
      | 'not-crawled'
      | 'status-error'
      | 'noindex'
      | 'canonicalised'
      | 'redirect'
      | 'blocked-robots';
  }[] {
    const threshold = Math.max(0, Math.min(1, opts.priorityThreshold ?? 0.8));
    const limit = Math.max(1, Math.min(10_000, opts.limit ?? 1000));
    const rows = this.db
      .prepare(
        `SELECT
           s.url            AS url,
           s.priority       AS priority,
           s.changefreq     AS changefreq,
           s.lastmod        AS lastmod,
           s.source_sitemap AS source_sitemap,
           u.status_code    AS status_code,
           u.indexability   AS indexability
         FROM sitemap_urls s
         LEFT JOIN urls u ON u.url = s.url
         WHERE s.priority IS NOT NULL AND s.priority >= ?
         ORDER BY s.priority DESC, s.url ASC`,
      )
      .all(threshold) as {
      url: string;
      priority: number;
      changefreq: string | null;
      lastmod: string | null;
      source_sitemap: string;
      status_code: number | null;
      indexability: string | null;
    }[];
    const out: ReturnType<ProjectDb['getSitemapPriorityMismatch']> = [];
    for (const r of rows) {
      let issue: (typeof out)[number]['issue'] | null = null;
      if (r.status_code === null || r.indexability === null) {
        issue = 'not-crawled';
      } else if (r.status_code >= 400) {
        issue = 'status-error';
      } else if (r.indexability === 'non-indexable:noindex') {
        issue = 'noindex';
      } else if (r.indexability === 'non-indexable:canonical') {
        issue = 'canonicalised';
      } else if (r.indexability === 'non-indexable:redirect') {
        issue = 'redirect';
      } else if (r.indexability === 'non-indexable:robots-blocked') {
        issue = 'blocked-robots';
      }
      if (issue === null) continue;
      out.push({
        url: r.url,
        declaredPriority: r.priority,
        declaredChangefreq: r.changefreq,
        declaredLastmod: r.lastmod,
        sourceSitemap: r.source_sitemap,
        actualStatusCode: r.status_code,
        actualIndexability: r.indexability,
        issue,
      });
      if (out.length >= limit) break;
    }
    return out;
  }

  /**
   * V2 Faz 14 — Query-string variant grouping. Surface base URLs (path
   * without `?…`) that have multiple variant URLs in the crawl —
   * typically session IDs / faceted nav / utm_*-style trackers that
   * the URL normaliser didn't strip (or that the user disabled
   * stripping for). Each group carries variant count + sample query
   * strings so the user can decide whether to add the params to the
   * normaliser's strip-list or to exclude them via include/exclude
   * patterns. Excludes URLs without a query string (they can't be in
   * a multi-variant group by definition) and singletons (count = 1).
   */
  getQueryStringVariantGroups(
    opts: { limit?: number; sampleLimit?: number } = {},
  ): {
    baseUrl: string;
    variantCount: number;
    sampleQueries: string[];
  }[] {
    const limit = Math.max(1, Math.min(5000, opts.limit ?? 500));
    const sampleLimit = Math.max(1, Math.min(20, opts.sampleLimit ?? 5));
    const rows = this.db
      .prepare(
        `SELECT url FROM urls
          WHERE is_external = 0
            AND content_kind = 'html'
            AND INSTR(url, '?') > 0`,
      )
      .all() as { url: string }[];
    // SQLite SUBSTR with INSTR works in principle but URL parsing in JS
    // is more robust (handles bare `#`, malformed query, etc.). Group
    // in memory — query-bearing pages are a small subset of the total
    // crawl in practice (handful of K at most for million-URL crawls).
    const groups = new Map<string, { count: number; samples: string[] }>();
    for (const r of rows) {
      let baseUrl: string;
      let query: string;
      try {
        const u = new URL(r.url);
        baseUrl = `${u.protocol}//${u.host}${u.pathname}`;
        query = u.search; // includes leading '?'
        if (!query) continue;
      } catch {
        continue;
      }
      let g = groups.get(baseUrl);
      if (!g) {
        g = { count: 0, samples: [] };
        groups.set(baseUrl, g);
      }
      g.count += 1;
      if (g.samples.length < sampleLimit) g.samples.push(query);
    }
    return [...groups.entries()]
      .filter(([, v]) => v.count > 1)
      .map(([baseUrl, v]) => ({
        baseUrl,
        variantCount: v.count,
        sampleQueries: v.samples,
      }))
      .sort(
        (a, b) =>
          b.variantCount - a.variantCount || a.baseUrl.localeCompare(b.baseUrl),
      )
      .slice(0, limit);
  }

  /**
   * Status-code histogram across internal URLs (every kind, not just HTML —
   * users want to see image 4xx, JS 5xx, etc.). Null status (network error)
   * is included as its own bucket so timeouts don't disappear.
   */
  getStatusCodeHistogram(): { status: number | null; count: number }[] {
    return this.db
      .prepare(
        `SELECT status_code AS status, COUNT(*) AS count
         FROM urls
         WHERE is_external = 0
         GROUP BY status_code
         ORDER BY status_code IS NULL, status_code`,
      )
      .all() as { status: number | null; count: number }[];
  }

  /**
   * Indexability distribution across internal URLs. `indexable` plus one
   * bucket per `non-indexable:…` reason gives the user a
   * one-glance breakdown of why pages are or aren't reaching Google.
   * Ordered by `count DESC` so the dominant bucket sits at the top.
   */
  getIndexabilityDistribution(): { indexability: string; count: number }[] {
    return this.db
      .prepare(
        `SELECT indexability, COUNT(*) AS count
         FROM urls
         WHERE is_external = 0 AND indexability IS NOT NULL
         GROUP BY indexability
         ORDER BY count DESC, indexability`,
      )
      .all() as { indexability: string; count: number }[];
  }

  /**
   * Content-kind distribution across internal URLs (HTML / CSS / JS /
   * image / font / pdf / other). Mirrors `content_kind` exactly; useful
   * for spotting unexpectedly large non-HTML payloads (e.g. an asset CDN
   * accidentally crawled in-scope).
   */
  getContentKindDistribution(): { contentKind: string; count: number }[] {
    return this.db
      .prepare(
        `SELECT content_kind AS contentKind, COUNT(*) AS count
         FROM urls
         WHERE is_external = 0 AND content_kind IS NOT NULL
         GROUP BY content_kind
         ORDER BY count DESC, content_kind`,
      )
      .all() as { contentKind: string; count: number }[];
  }

  /**
   * Click-depth distribution for internal HTML pages — the canonical
   * "site architecture flatness" metric. Shallow sites bias toward depths
   * 0–2; sites with orphaned / deeply nested clusters show a long tail.
   */
  getDepthHistogram(): { depth: number; count: number }[] {
    return this.db
      .prepare(
        `SELECT depth, COUNT(*) AS count
         FROM urls
         WHERE is_external = 0 AND content_kind = 'html'
         GROUP BY depth
         ORDER BY depth`,
      )
      .all() as { depth: number; count: number }[];
  }

  /**
   * Response-time distribution across internal URLs. Six buckets matching
   * Web Vitals-adjacent thresholds (<100ms excellent → >10s timeout-zone)
   * plus a "No response" row for fetches that returned null status (DNS
   * fail, connection refused, AbortController timeout). Buckets are
   * always returned in order so the chart reads left-to-right.
   */
  getResponseTimeHistogram(): { label: string; count: number }[] {
    const out: { label: string; count: number }[] = [];
    const noResp = (
      this.db
        .prepare(
          'SELECT COUNT(*) AS c FROM urls WHERE is_external = 0 AND response_time_ms IS NULL',
        )
        .get() as { c: number }
    ).c;
    if (noResp > 0) out.push({ label: 'No response', count: noResp });

    const buckets: { label: string; min: number; max: number | null }[] = [
      { label: '< 100ms', min: 0, max: 100 },
      { label: '100–500ms', min: 100, max: 500 },
      { label: '500ms–1s', min: 500, max: 1000 },
      { label: '1–3s', min: 1000, max: 3000 },
      { label: '3–10s', min: 3000, max: 10000 },
      { label: '> 10s', min: 10000, max: null },
    ];
    for (const b of buckets) {
      const sql =
        b.max === null
          ? 'SELECT COUNT(*) AS c FROM urls WHERE is_external = 0 AND response_time_ms >= ?'
          : 'SELECT COUNT(*) AS c FROM urls WHERE is_external = 0 AND response_time_ms >= ? AND response_time_ms < ?';
      const params = b.max === null ? [b.min] : [b.min, b.max];
      const c = (this.db.prepare(sql).get(...params) as { c: number }).c;
      out.push({ label: b.label, count: c });
    }
    return out;
  }

  /**
   * Store all `<img>` occurrences for a given page. Each unique image src
   * lives once in the `images` table with an `occurrences` counter; the
   * `image_usages` table records which page used which image and the alt
   * text attached at that usage site (alt can differ per page).
   */
  insertImages(fromUrlId: number, images: DiscoveredImage[]): void {
    if (images.length === 0) return;
    const upsertImage = this.db.prepare(
      `INSERT INTO images (src, alt, width, height, is_internal, occurrences, is_variant)
       VALUES (?, ?, ?, ?, ?, 1, ?)
       ON CONFLICT(src) DO UPDATE SET
         occurrences = occurrences + 1,
         -- A variant anywhere that is also a slot somewhere is a slot.
         is_variant = MIN(images.is_variant, excluded.is_variant),
         -- Fill in alt / dimensions from later occurrences only if the
         -- current stored row is missing them.
         alt = COALESCE(images.alt, excluded.alt),
         width = COALESCE(images.width, excluded.width),
         height = COALESCE(images.height, excluded.height)
       RETURNING id`,
    );
    const upsertUsage = this.db.prepare(
      `INSERT INTO image_usages (from_url_id, image_id, alt, is_variant, lazy, has_title)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(from_url_id, image_id) DO UPDATE SET
         alt = excluded.alt,
         -- NULL = not an <img> slot of its own (variant / share card).
         has_title = COALESCE(excluded.has_title, image_usages.has_title),
         is_variant = MIN(image_usages.is_variant, excluded.is_variant),
         -- An eager use wins; COALESCE so a NULL (share card) never masks it.
         lazy = MIN(COALESCE(image_usages.lazy, excluded.lazy), COALESCE(excluded.lazy, image_usages.lazy))`,
    );
    const ownsTx = !this.isInTransaction();
    if (ownsTx) this.db.exec('BEGIN');
    try {
      for (const img of images) {
        const variant = img.variant ? 1 : 0;
        const row = upsertImage.get(
          img.src,
          img.alt,
          img.width,
          img.height,
          img.isInternal ? 1 : 0,
          variant,
        ) as { id: number };
        upsertUsage.run(
          fromUrlId,
          row.id,
          img.alt,
          variant,
          img.lazy === undefined ? null : img.lazy ? 1 : 0,
          img.hasTitle === undefined ? null : img.hasTitle ? 1 : 0,
        );
      }
      if (ownsTx) this.db.exec('COMMIT');
    } catch (err) {
      if (ownsTx) {
        try {
          this.db.exec('ROLLBACK');
        } catch {
          /* ignore */
        }
      }
      throw err;
    }
  }

  /**
   * Record which scripts / stylesheets / fonts / media a page references.
   * One `resources` row per distinct URL, one `resource_usages` row per
   * (page, resource) — the shape `images` / `image_usages` use. Runs inside
   * the caller's `writeFetchedUrl` transaction.
   */
  insertResources(fromUrlId: number, resources: DiscoveredResource[]): void {
    if (resources.length === 0) return;
    const upsertResource = this.db.prepare(
      `INSERT INTO resources (url, kind) VALUES (?, ?)
       ON CONFLICT(url) DO UPDATE SET kind = excluded.kind
       RETURNING id`,
    );
    const insertUsage = this.db.prepare(
      `INSERT OR IGNORE INTO resource_usages (from_url_id, resource_id) VALUES (?, ?)`,
    );
    const seen = new Set<string>();
    for (const r of resources) {
      if (seen.has(r.url)) continue;
      seen.add(r.url);
      const row = upsertResource.get(r.url, r.kind) as { id: number };
      insertUsage.run(fromUrlId, row.id);
    }
  }

  /** Record a page's uncrawlable links. Runs inside the caller's
   *  `writeFetchedUrl` transaction; the parser already deduped and capped them. */
  insertUncrawlableLinks(fromUrlId: number, links: UncrawlableLink[]): void {
    const stmt = this.db.prepare(
      `INSERT INTO uncrawlable_links
         (from_url_id, to_url, code, kind, element, anchor, link_path, link_position, is_internal)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const l of links) {
      stmt.run(
        fromUrlId,
        l.toUrl,
        l.code,
        l.kind,
        l.element,
        l.anchor,
        l.linkPath,
        l.linkPosition,
        l.isInternal ? 1 : 0,
      );
    }
  }

  /** Every recorded uncrawlable link with its page, for the bulk export.
   *  Keyset-paged like `iterateLinks`. */
  *iterateUncrawlableLinks(): IterableIterator<UncrawlableLinkExportRow> {
    const stmt = this.db.prepare(
      `SELECT u.id, f.url AS from_url, u.to_url, t.status_code AS to_status, u.code,
              u.kind, u.element, u.anchor, u.link_position, u.link_path, u.is_internal
         FROM uncrawlable_links u
         JOIN urls f ON f.id = u.from_url_id
         LEFT JOIN urls t ON t.url = u.to_url
        WHERE u.id > ?
        ORDER BY u.id ASC LIMIT 2000`,
    );
    let lastId = 0;
    for (;;) {
      const rows = stmt.all(lastId) as unknown as (UncrawlableLinkExportRow & { id: number })[];
      if (rows.length === 0) return;
      for (const r of rows) {
        lastId = r.id;
        yield r;
      }
      if (rows.length < 2000) return;
    }
  }

  /**
   * Flag already-crawled URLs as part of a crawl trap the crawler only
   * recognised after fetching them (a calendar's pages look ordinary one
   * at a time). Chunked under SQLite's parameter limit.
   */
  markUrlTrap(urls: readonly string[], kind: string): void {
    for (let i = 0; i < urls.length; i += 500) {
      const slice = urls.slice(i, i + 500);
      this.db
        .prepare(`UPDATE urls SET url_trap = ? WHERE url IN (${slice.map(() => '?').join(',')})`)
        .run(kind, ...slice);
    }
  }

  /**
   * Make sure each image has an `images` row for the post-crawl probes
   * without recording a usage. An image that is also shown via `<img>`
   * somewhere keeps its usage-derived alt and occurrence count.
   */
  registerProbeOnlyImages(images: DiscoveredImage[]): void {
    const insert = this.db.prepare(
      `INSERT INTO images (src, alt, width, height, is_internal, occurrences)
       VALUES (?, NULL, NULL, NULL, ?, 0)
       ON CONFLICT(src) DO NOTHING`,
    );
    for (const img of images) insert.run(img.src, img.isInternal ? 1 : 0);
  }

  /**
   * Return link rows whose destination is a 4xx/5xx URL or never answered
   * (timeout, refused connection, DNS failure). Joins the link
   * catalogue to the URL table twice — once for the source page's status,
   * once for the destination's. `internal` filter: 'all' | 'internal' | 'external'.
   */
  queryBrokenLinks(params: {
    limit: number;
    offset: number;
    internal?: 'all' | 'internal' | 'external';
    search?: string;
  }): { rows: BrokenLinkRow[]; total: number; uniqueTargets: number } {
    const where: string[] = [BROKEN_TARGET_SQL];
    const args: (string | number)[] = [];
    const internal = params.internal ?? 'all';
    if (internal === 'internal') where.push('l.is_internal = 1');
    else if (internal === 'external') where.push('l.is_internal = 0');
    if (params.search) {
      const fromSql = urlMatchSql('f.url', params.search, 'contains', args);
      const toSql = urlMatchSql('l.to_url', params.search, 'contains', args);
      where.push(`(${fromSql} OR ${toSql})`);
    }
    const whereSql = `WHERE ${where.join(' AND ')}`;
    const totalRow = this.db
      .prepare(
        `SELECT COUNT(*) AS c, COUNT(DISTINCT l.to_url) AS u
         FROM links l
         JOIN urls f ON l.from_url_id = f.id
         JOIN urls t ON l.to_url = t.url
         ${whereSql}`,
      )
      .get(...args) as { c: number; u: number };
    const rowsDb = this.db
      .prepare(
        `SELECT f.id AS from_url_id, f.url AS from_url, f.status_code AS from_status,
                l.to_url AS to_url, t.status_code AS to_status,
                l.anchor, l.rel, l.is_internal
         FROM links l
         JOIN urls f ON l.from_url_id = f.id
         JOIN urls t ON l.to_url = t.url
         ${whereSql}
         ORDER BY t.status_code DESC, f.id, l.id
         LIMIT ? OFFSET ?`,
      )
      .all(...args, params.limit, params.offset) as unknown as {
      from_url_id: number;
      from_url: string;
      from_status: number | null;
      to_url: string;
      to_status: number | null;
      anchor: string | null;
      rel: string | null;
      is_internal: number;
    }[];
    return {
      total: totalRow.c,
      uniqueTargets: totalRow.u,
      rows: rowsDb.map((r) => ({
        fromUrlId: r.from_url_id,
        fromUrl: r.from_url,
        fromStatusCode: r.from_status,
        toUrl: r.to_url,
        toStatusCode: r.to_status,
        anchor: r.anchor,
        rel: r.rel,
        isInternal: r.is_internal === 1,
      })),
    };
  }

  /**
   * Faz 7 — store one PageSpeed Insights audit result. Keyed by
   * (url, strategy); re-running an audit overwrites the previous row.
   */
  upsertPagespeedResult(
    url: string,
    strategy: PagespeedStrategy,
    m: PagespeedMetrics,
  ): void {
    this.db
      .prepare(
        `INSERT INTO pagespeed_results
           (url, strategy, performance, lcp, cls, fcp, tbt, speed_index,
            tti, max_potential_fid, inp,
            status, error, fetched_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(url, strategy) DO UPDATE SET
           performance = excluded.performance,
           lcp = excluded.lcp,
           cls = excluded.cls,
           fcp = excluded.fcp,
           tbt = excluded.tbt,
           speed_index = excluded.speed_index,
           tti = excluded.tti,
           max_potential_fid = excluded.max_potential_fid,
           inp = excluded.inp,
           status = excluded.status,
           error = excluded.error,
           fetched_at = excluded.fetched_at`,
      )
      .run(
        url,
        strategy,
        m.performance,
        m.lcp,
        m.cls,
        m.fcp,
        m.tbt,
        m.speedIndex,
        m.tti,
        m.maxPotentialFid,
        m.inp,
        m.status,
        m.error,
        m.fetchedAt,
      );
  }

  /**
   * Faz 7 — candidate query for the PageSpeed tab. Returns crawled
   * internal HTML 2xx pages (the universe PSI can be run against)
   * left-joined with any stored mobile + desktop audit results.
   */
  queryPagespeed(params: {
    limit: number;
    offset: number;
    search?: string;
    filter?: 'all' | 'tested' | 'untested';
  }): { rows: PagespeedRow[]; total: number } {
    const where: string[] = [
      "u.is_external = 0 AND u.content_kind = 'html'",
      'u.status_code >= 200 AND u.status_code < 300',
    ];
    const args: (string | number)[] = [];
    if (params.search) {
      where.push(urlMatchSql('u.url', params.search, 'contains', args));
    }
    const filter = params.filter ?? 'all';
    if (filter === 'tested') {
      where.push('(pm.url IS NOT NULL OR pd.url IS NOT NULL)');
    } else if (filter === 'untested') {
      where.push('pm.url IS NULL AND pd.url IS NULL');
    }
    const whereSql = `WHERE ${where.join(' AND ')}`;
    const joinSql = `
      FROM urls u
      LEFT JOIN pagespeed_results pm ON pm.url = u.url AND pm.strategy = 'mobile'
      LEFT JOIN pagespeed_results pd ON pd.url = u.url AND pd.strategy = 'desktop'`;

    const totalRow = this.db
      .prepare(`SELECT COUNT(*) AS c ${joinSql} ${whereSql}`)
      .get(...args) as { c: number };

    const rowsDb = this.db
      .prepare(
        `SELECT u.id AS id, u.url AS url, u.status_code AS status_code,
                pm.performance AS m_perf, pm.lcp AS m_lcp, pm.cls AS m_cls,
                pm.fcp AS m_fcp, pm.tbt AS m_tbt, pm.speed_index AS m_si,
                pm.tti AS m_tti, pm.max_potential_fid AS m_mpfid, pm.inp AS m_inp,
                pm.status AS m_status, pm.error AS m_error, pm.fetched_at AS m_fetched,
                pd.performance AS d_perf, pd.lcp AS d_lcp, pd.cls AS d_cls,
                pd.fcp AS d_fcp, pd.tbt AS d_tbt, pd.speed_index AS d_si,
                pd.tti AS d_tti, pd.max_potential_fid AS d_mpfid, pd.inp AS d_inp,
                pd.status AS d_status, pd.error AS d_error, pd.fetched_at AS d_fetched
         ${joinSql}
         ${whereSql}
         ORDER BY u.inlinks DESC, u.url ASC
         LIMIT ? OFFSET ?`,
      )
      .all(...args, params.limit, params.offset) as unknown as Record<
      string,
      unknown
    >[];

    const metrics = (
      r: Record<string, unknown>,
      p: string,
    ): PagespeedMetrics | null => {
      const status = r[`${p}_status`];
      if (typeof status !== 'string') return null;
      return {
        performance: (r[`${p}_perf`] as number | null) ?? null,
        lcp: (r[`${p}_lcp`] as number | null) ?? null,
        cls: (r[`${p}_cls`] as number | null) ?? null,
        fcp: (r[`${p}_fcp`] as number | null) ?? null,
        tbt: (r[`${p}_tbt`] as number | null) ?? null,
        speedIndex: (r[`${p}_si`] as number | null) ?? null,
        tti: (r[`${p}_tti`] as number | null) ?? null,
        maxPotentialFid: (r[`${p}_mpfid`] as number | null) ?? null,
        inp: (r[`${p}_inp`] as number | null) ?? null,
        status: status === 'ok' ? 'ok' : 'error',
        error: (r[`${p}_error`] as string | null) ?? null,
        fetchedAt: (r[`${p}_fetched`] as string | null) ?? '',
      };
    };

    return {
      total: totalRow.c,
      rows: rowsDb.map((r) => ({
        id: r['id'] as number,
        url: r['url'] as string,
        statusCode: (r['status_code'] as number | null) ?? null,
        mobile: metrics(r, 'm'),
        desktop: metrics(r, 'd'),
      })),
    };
  }

  /**
   * Store one CrUX field-data record, keyed by (url, form_factor);
   * re-fetching overwrites the previous row.
   */
  upsertCruxResult(
    url: string,
    formFactor: CruxFormFactor,
    m: CruxMetrics,
  ): void {
    this.db
      .prepare(
        `INSERT INTO crux_results
           (url, form_factor, lcp, cls, inp, fcp, ttfb,
            status, error, collection_period, fetched_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(url, form_factor) DO UPDATE SET
           lcp = excluded.lcp,
           cls = excluded.cls,
           inp = excluded.inp,
           fcp = excluded.fcp,
           ttfb = excluded.ttfb,
           status = excluded.status,
           error = excluded.error,
           collection_period = excluded.collection_period,
           fetched_at = excluded.fetched_at`,
      )
      .run(
        url,
        formFactor,
        m.lcp,
        m.cls,
        m.inp,
        m.fcp,
        m.ttfb,
        m.status,
        m.error,
        m.collectionPeriod,
        m.fetchedAt,
      );
  }

  /**
   * Candidate query for the CrUX tab. Returns crawled internal HTML 2xx
   * pages left-joined with any stored phone + desktop field records.
   */
  queryCrux(params: {
    limit: number;
    offset: number;
    search?: string;
    filter?: 'all' | 'tested' | 'untested';
  }): { rows: CruxRow[]; total: number } {
    const where: string[] = [
      "u.is_external = 0 AND u.content_kind = 'html'",
      'u.status_code >= 200 AND u.status_code < 300',
    ];
    const args: (string | number)[] = [];
    if (params.search) {
      where.push(urlMatchSql('u.url', params.search, 'contains', args));
    }
    const filter = params.filter ?? 'all';
    if (filter === 'tested') {
      where.push('(cp.url IS NOT NULL OR cd.url IS NOT NULL)');
    } else if (filter === 'untested') {
      where.push('cp.url IS NULL AND cd.url IS NULL');
    }
    const whereSql = `WHERE ${where.join(' AND ')}`;
    const joinSql = `
      FROM urls u
      LEFT JOIN crux_results cp ON cp.url = u.url AND cp.form_factor = 'phone'
      LEFT JOIN crux_results cd ON cd.url = u.url AND cd.form_factor = 'desktop'`;

    const totalRow = this.db
      .prepare(`SELECT COUNT(*) AS c ${joinSql} ${whereSql}`)
      .get(...args) as { c: number };

    const rowsDb = this.db
      .prepare(
        `SELECT u.id AS id, u.url AS url, u.status_code AS status_code,
                cp.lcp AS p_lcp, cp.cls AS p_cls, cp.inp AS p_inp,
                cp.fcp AS p_fcp, cp.ttfb AS p_ttfb, cp.status AS p_status,
                cp.error AS p_error, cp.collection_period AS p_period, cp.fetched_at AS p_fetched,
                cd.lcp AS d_lcp, cd.cls AS d_cls, cd.inp AS d_inp,
                cd.fcp AS d_fcp, cd.ttfb AS d_ttfb, cd.status AS d_status,
                cd.error AS d_error, cd.collection_period AS d_period, cd.fetched_at AS d_fetched
         ${joinSql}
         ${whereSql}
         ORDER BY u.inlinks DESC, u.url ASC
         LIMIT ? OFFSET ?`,
      )
      .all(...args, params.limit, params.offset) as unknown as Record<
      string,
      unknown
    >[];

    const metrics = (
      r: Record<string, unknown>,
      p: string,
    ): CruxMetrics | null => {
      const status = r[`${p}_status`];
      if (typeof status !== 'string') return null;
      return {
        lcp: (r[`${p}_lcp`] as number | null) ?? null,
        cls: (r[`${p}_cls`] as number | null) ?? null,
        inp: (r[`${p}_inp`] as number | null) ?? null,
        fcp: (r[`${p}_fcp`] as number | null) ?? null,
        ttfb: (r[`${p}_ttfb`] as number | null) ?? null,
        status:
          status === 'ok' ? 'ok' : status === 'nodata' ? 'nodata' : 'error',
        error: (r[`${p}_error`] as string | null) ?? null,
        collectionPeriod: (r[`${p}_period`] as string | null) ?? null,
        fetchedAt: (r[`${p}_fetched`] as string | null) ?? '',
      };
    };

    return {
      total: totalRow.c,
      rows: rowsDb.map((r) => ({
        id: r['id'] as number,
        url: r['url'] as string,
        statusCode: (r['status_code'] as number | null) ?? null,
        phone: metrics(r, 'p'),
        desktop: metrics(r, 'd'),
      })),
    };
  }

  /**
   * Raw stored HTML body + declared `html[lang]` for one URL. Feeds the
   * spelling check, which prefers the crawl-time snapshot over re-fetching
   * the page. `body` is null when body snapshots were disabled for the
   * crawl, in which case the caller re-fetches.
   */
  getUrlBodyAndLang(
    url: string,
  ): { body: string | null; lang: string | null } | null {
    const row = this.db
      .prepare(
        `SELECT u.lang AS lang, s.body AS body
           FROM urls u
           LEFT JOIN url_sources s ON s.url_id = u.id
          WHERE u.url = ?`,
      )
      .get(url) as { lang: string | null; body: string | Uint8Array | null } | undefined;
    if (!row) return null;
    return { body: this.bodies.unpack(row.body), lang: row.lang ?? null };
  }

  /**
   * Store one LanguageTool check result, keyed by url; re-checking a page
   * overwrites the previous row. `matches` is persisted as a JSON array.
   */
  upsertSpellingResult(url: string, r: SpellingResult): void {
    this.db
      .prepare(
        `INSERT INTO spelling_results
           (url, language, detected_language, declared_language,
            match_count, matches, status, engine, error, fetched_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(url) DO UPDATE SET
           language = excluded.language,
           detected_language = excluded.detected_language,
           declared_language = excluded.declared_language,
           match_count = excluded.match_count,
           matches = excluded.matches,
           status = excluded.status,
           engine = excluded.engine,
           error = excluded.error,
           fetched_at = excluded.fetched_at`,
      )
      .run(
        url,
        r.language,
        r.detectedLanguage,
        r.declaredLanguage,
        r.matchCount,
        r.matches.length > 0 ? JSON.stringify(r.matches) : null,
        r.status,
        r.engine,
        r.error,
        r.fetchedAt,
      );
  }

  /**
   * Candidate query for the Spelling tab. Returns crawled internal HTML
   * 2xx pages left-joined with any stored check summary. The full match
   * list is deliberately NOT selected here — it can be thousands of
   * entries per page; the Detail panel loads it per-URL on demand.
   */
  querySpelling(params: {
    limit: number;
    offset: number;
    search?: string;
    filter?: 'all' | 'checked' | 'unchecked' | 'errors' | 'unsupported';
  }): { rows: SpellingRow[]; total: number } {
    const where: string[] = [
      "u.is_external = 0 AND u.content_kind = 'html'",
      'u.status_code >= 200 AND u.status_code < 300',
    ];
    const args: (string | number)[] = [];
    if (params.search) {
      where.push(urlMatchSql('u.url', params.search, 'contains', args));
    }
    const filter = params.filter ?? 'all';
    if (filter === 'checked') where.push('s.url IS NOT NULL');
    else if (filter === 'unchecked') where.push('s.url IS NULL');
    else if (filter === 'errors') where.push('s.match_count > 0');
    else if (filter === 'unsupported') where.push("s.status = 'unsupported'");

    const whereSql = `WHERE ${where.join(' AND ')}`;
    const joinSql = `
      FROM urls u
      LEFT JOIN spelling_results s ON s.url = u.url`;

    const totalRow = this.db
      .prepare(`SELECT COUNT(*) AS c ${joinSql} ${whereSql}`)
      .get(...args) as { c: number };

    const rowsDb = this.db
      .prepare(
        `SELECT u.id AS id, u.url AS url, u.lang AS lang, u.word_count AS word_count,
                s.language AS language,
                s.detected_language AS detected_language,
                s.match_count AS match_count,
                s.status AS status, s.engine AS engine,
                s.error AS error, s.fetched_at AS fetched_at
         ${joinSql}
         ${whereSql}
         ORDER BY s.match_count DESC, u.inlinks DESC, u.url ASC
         LIMIT ? OFFSET ?`,
      )
      .all(...args, params.limit, params.offset) as unknown as Record<
      string,
      unknown
    >[];

    return {
      total: totalRow.c,
      rows: rowsDb.map((r) => ({
        id: r['id'] as number,
        url: r['url'] as string,
        lang: (r['lang'] as string | null) ?? null,
        wordCount: (r['word_count'] as number | null) ?? null,
        language: (r['language'] as string | null) ?? null,
        detectedLanguage: (r['detected_language'] as string | null) ?? null,
        matchCount: (r['match_count'] as number | null) ?? null,
        status: parseSpellingStatus(r['status']),
        engine: parseSpellingEngine(r['engine']),
        error: (r['error'] as string | null) ?? null,
        fetchedAt: (r['fetched_at'] as string | null) ?? null,
      })),
    };
  }

  /**
   * Full stored match list for one URL — drives the Detail panel's
   * Spelling & Grammar sub-tab. Returns null when the page was never
   * checked. A corrupt `matches` blob degrades to an empty list rather
   * than throwing.
   */
  getSpellingMatches(url: string): {
    url: string;
    language: string | null;
    detectedLanguage: string | null;
    declaredLanguage: string | null;
    status: SpellingStatus | null;
    engine: SpellingEngine | null;
    error: string | null;
    fetchedAt: string | null;
    matches: SpellingMatch[];
  } | null {
    const row = this.db
      .prepare(
        `SELECT url, language, detected_language, declared_language,
                matches, status, engine, error, fetched_at
           FROM spelling_results WHERE url = ?`,
      )
      .get(url) as
      | {
          url: string;
          language: string | null;
          detected_language: string | null;
          declared_language: string | null;
          matches: string | null;
          status: string;
          engine: string | null;
          error: string | null;
          fetched_at: string | null;
        }
      | undefined;
    if (!row) return null;

    let matches: SpellingMatch[] = [];
    if (row.matches) {
      try {
        const parsed = JSON.parse(row.matches) as unknown;
        if (Array.isArray(parsed)) matches = parsed as SpellingMatch[];
      } catch {
        // Corrupt blob — surface the summary without the list.
      }
    }
    return {
      url: row.url,
      language: row.language,
      detectedLanguage: row.detected_language,
      declaredLanguage: row.declared_language,
      status: parseSpellingStatus(row.status),
      engine: parseSpellingEngine(row.engine),
      error: row.error,
      fetchedAt: row.fetched_at,
      matches,
    };
  }

  /**
   * Faz 7 — wholesale-replace the stored Google Search Console data.
   * Each GSC pull is a fresh snapshot for a date range, so the old rows
   * are dropped and the new set inserted in one transaction.
   */
  replaceGscResults(
    rows: {
      url: string;
      clicks: number;
      impressions: number;
      ctr: number;
      position: number;
    }[],
    fetchedAt: string,
    accountId = '',
  ): void {
    this.runInTransaction(() => {
      // Scoped to this account — a blanket DELETE would wipe every other
      // linked account's snapshot on each pull.
      this.db.prepare('DELETE FROM gsc_results WHERE account_id = ?').run(accountId);
      const CHUNK = 400;
      for (let i = 0; i < rows.length; i += CHUNK) {
        const slice = rows.slice(i, i + CHUNK);
        const placeholders = slice.map(() => '(?, ?, ?, ?, ?, ?, ?)').join(',');
        const args: (string | number)[] = [];
        for (const r of slice) {
          args.push(r.url, accountId, r.clicks, r.impressions, r.ctr, r.position, fetchedAt);
        }
        this.db
          .prepare(
            `INSERT OR REPLACE INTO gsc_results
               (url, account_id, clicks, impressions, ctr, position, fetched_at)
             VALUES ${placeholders}`,
          )
          .run(...args);
      }
    });
  }

  /**
   * Adopt rows left by a pre-multi-account version (`account_id = ''`)
   * into a real account id, so an upgraded project keeps the data it
   * already pulled instead of showing an empty table until the next
   * fetch. Idempotent: once relabelled there is nothing left to move,
   * and a collision with an already-migrated row is ignored.
   */
  adoptLegacyGoogleRows(table: string, accountId: string): number {
    if (!accountId) return 0;
    const allowed = ['gsc_results', 'ga4_results', 'gsc_inspection_results'];
    if (!allowed.includes(table)) return 0;
    const res = this.db
      .prepare(
        `UPDATE OR IGNORE ${table} SET account_id = ? WHERE account_id = ''`,
      )
      .run(accountId);
    const moved = Number(res.changes ?? 0);
    if (moved > 0) {
      // Anything that collided with an existing row for this account is
      // a stale duplicate — drop it so '' can never resurface.
      this.db.prepare(`DELETE FROM ${table} WHERE account_id = ''`).run();
    }
    return moved;
  }

  /**
   * Account id of the most recent pull stored in a GSC / GA4 results
   * table, or '' when the table is empty (or holds only pre-multi-account
   * rows). For readers that can't see the desktop's linked-account list —
   * the MCP server — when the project has no saved account choice: the
   * desktop adopts legacy rows into its first linked account without
   * saving one.
   */
  latestGoogleAccountId(table: 'gsc_results' | 'ga4_results'): string {
    const allowed = ['gsc_results', 'ga4_results'];
    if (!allowed.includes(table)) return '';
    const row = this.db
      .prepare(`SELECT account_id FROM ${table} ORDER BY fetched_at DESC LIMIT 1`)
      .get() as { account_id: string } | undefined;
    return row?.account_id ?? '';
  }

  /**
   * Faz 7 — candidate query for the Search Console tab. Crawled internal
   * HTML 2xx pages left-joined with their stored GSC metrics, ordered
   * impressions-first so the pages Google shows most surface at the top.
   */
  queryGsc(params: {
    limit: number;
    offset: number;
    search?: string;
    filter?: GscPreset;
    accountId?: string;
    /** Mirror Screaming Frog's URL-matching options when joining GSC data
     *  onto crawled pages. Default slash-insensitive so a GSC `/page`
     *  attaches to a crawled `/page/` (and vice versa) instead of showing
     *  "—" — the same normalisation `gscOrphanUrls` already applies. */
    matchSlash?: boolean;
    matchCase?: boolean;
  }): { rows: GscRow[]; total: number } {
    const filter: GscPreset = params.filter ?? 'all';
    const matchSlash = params.matchSlash ?? true;
    const matchCase = params.matchCase ?? false;
    // ON-condition builder between an indexed lookup column `probe` (the
    // table joined INTO) and the driver column `drive`. Slash-tolerance
    // keeps `probe` an equality target so its `url` index still serves the
    // lookup (exact, add-slash, strip-slash all resolve to `probe = <value>`).
    // Case-folding is opt-in and rare — it wraps both sides in LOWER and
    // gives up the index, which is acceptable since `gsc_results` is small.
    const urlMatch = (probe: string, drive: string): string => {
      const eq = (p: string, d: string): string =>
        matchCase ? `LOWER(${p}) = LOWER(${d})` : `${p} = ${d}`;
      if (!matchSlash) return eq(probe, drive);
      return (
        `(${eq(probe, drive)}` +
        ` OR ${eq(probe, `${drive} || '/'`)}` +
        ` OR ${eq(probe, `RTRIM(${drive}, '/')`)})`
      );
    };
    // Every join below is account-scoped: with several linked accounts a
    // bare `g.url = u.url` would fan out one row per account.
    const accountId = params.accountId ?? '';
    // The full column projection + row mapper is shared by both the
    // crawled-pages branch and the orphan branch below.
    const selectCols = `u.id AS id, g.clicks AS clicks, g.impressions AS impressions,
                g.ctr AS ctr, g.position AS position,
                g.fetched_at AS g_fetched,
                i.verdict AS i_verdict,
                i.coverage_state AS i_coverage_state,
                i.robots_txt_state AS i_robots_txt_state,
                i.indexing_state AS i_indexing_state,
                i.last_crawl_time AS i_last_crawl_time,
                i.google_canonical AS i_google_canonical,
                i.user_canonical AS i_user_canonical,
                i.mobile_verdict AS i_mobile_verdict,
                i.amp_verdict AS i_amp_verdict,
                i.rich_results_verdict AS i_rich_results_verdict,
                i.status AS i_status,
                i.error AS i_error,
                i.fetched_at AS i_fetched`;
    const mapRow = (r: Record<string, unknown>): GscRow => {
      const gFetched = r['g_fetched'];
      const iFetched = r['i_fetched'];
      const iStatus = r['i_status'];
      return {
        id: (r['id'] as number | null) ?? null,
        url: r['url'] as string,
        statusCode: (r['status_code'] as number | null) ?? null,
        gsc:
          typeof gFetched === 'string'
            ? {
                clicks: (r['clicks'] as number | null) ?? 0,
                impressions: (r['impressions'] as number | null) ?? 0,
                ctr: (r['ctr'] as number | null) ?? 0,
                position: (r['position'] as number | null) ?? 0,
                fetchedAt: gFetched,
              }
            : null,
        inspection:
          typeof iFetched === 'string' && typeof iStatus === 'string'
            ? {
                verdict: (r['i_verdict'] as string | null) ?? null,
                coverageState: (r['i_coverage_state'] as string | null) ?? null,
                robotsTxtState: (r['i_robots_txt_state'] as string | null) ?? null,
                indexingState: (r['i_indexing_state'] as string | null) ?? null,
                lastCrawlTime: (r['i_last_crawl_time'] as string | null) ?? null,
                googleCanonical: (r['i_google_canonical'] as string | null) ?? null,
                userCanonical: (r['i_user_canonical'] as string | null) ?? null,
                mobileVerdict: (r['i_mobile_verdict'] as string | null) ?? null,
                ampVerdict: (r['i_amp_verdict'] as string | null) ?? null,
                richResultsVerdict:
                  (r['i_rich_results_verdict'] as string | null) ?? null,
                status: iStatus === 'error' ? 'error' : 'ok',
                error: (r['i_error'] as string | null) ?? null,
                fetchedAt: iFetched,
              }
            : null,
      };
    };

    // ── Orphan preset — GSC URLs missing from the crawl. Distinct
    //    candidate set (driven by gsc_results, not the crawled pages),
    //    so it gets its own query rather than a WHERE clause. ──────────
    if (filter === 'orphan') {
      const oWhere: string[] = ['(u.url IS NULL OR u.status_code IS NULL)'];
      const oArgs: (string | number)[] = [accountId, accountId];
      oWhere.push('g.account_id = ?');
      if (params.search) {
        oWhere.push(urlMatchSql('g.url', params.search, 'contains', oArgs));
      }
      const oJoin = `FROM gsc_results g
         LEFT JOIN urls u ON ${urlMatch('u.url', 'g.url')}
         LEFT JOIN gsc_inspection_results i ON ${urlMatch('i.url', 'g.url')} AND i.account_id = ?`;
      const oWhereSql = `WHERE ${oWhere.join(' AND ')}`;
      const oTotal = this.db
        .prepare(`SELECT COUNT(*) AS c ${oJoin} ${oWhereSql}`)
        .get(...oArgs) as { c: number };
      const oRows = this.db
        .prepare(
          `SELECT g.url AS url, u.status_code AS status_code, ${selectCols}
           ${oJoin}
           ${oWhereSql}
           ORDER BY g.impressions DESC, g.url ASC
           LIMIT ? OFFSET ?`,
        )
        .all(...oArgs, params.limit, params.offset) as unknown as Record<
        string,
        unknown
      >[];
      return { total: oTotal.c, rows: oRows.map(mapRow) };
    }

    // ── Crawled-pages branch — every other preset filters the set of
    //    crawled internal HTML 2xx pages. ─────────────────────────────
    const where: string[] = [
      "u.is_external = 0 AND u.content_kind = 'html'",
      'u.status_code >= 200 AND u.status_code < 300',
    ];
    // The two account placeholders sit in the JOINs, which precede the
    // WHERE clause in the statement — so they lead the argument list.
    const args: (string | number)[] = [accountId, accountId];
    if (params.search) {
      where.push(urlMatchSql('u.url', params.search, 'contains', args));
    }
    switch (filter) {
      case 'with-data':
        where.push('g.url IS NOT NULL');
        break;
      case 'without-data':
        where.push('g.url IS NULL');
        break;
      case 'clicks-above-0':
        where.push('COALESCE(g.clicks, 0) > 0');
        break;
      case 'non-indexable-with-data':
        where.push("g.url IS NOT NULL AND u.indexability != 'indexable'");
        break;
      case 'not-on-google':
        where.push("i.status = 'ok' AND i.verdict IN ('FAIL', 'NEUTRAL')");
        break;
      case 'indexable-not-indexed':
        where.push(
          "u.indexability = 'indexable' AND i.status = 'ok' AND i.verdict IN ('FAIL', 'NEUTRAL')",
        );
        break;
      case 'on-google-with-issues':
        where.push("i.status = 'ok' AND i.verdict = 'PARTIAL'");
        break;
      case 'canonical-mismatch':
        where.push(
          "i.status = 'ok' AND i.google_canonical IS NOT NULL AND i.google_canonical != ''" +
            " AND i.user_canonical IS NOT NULL AND i.user_canonical != ''" +
            ' AND i.google_canonical != i.user_canonical',
        );
        break;
      case 'not-mobile-friendly':
        where.push("i.status = 'ok' AND i.mobile_verdict = 'FAIL'");
        break;
      case 'amp-invalid':
        where.push("i.status = 'ok' AND i.amp_verdict = 'FAIL'");
        break;
      case 'rich-result-invalid':
        where.push("i.status = 'ok' AND i.rich_results_verdict = 'FAIL'");
        break;
      case 'all':
      default:
        break;
    }
    const whereSql = `WHERE ${where.join(' AND ')}`;
    const joinSql =
      `FROM urls u
       LEFT JOIN gsc_results g ON ${urlMatch('g.url', 'u.url')} AND g.account_id = ?
       LEFT JOIN gsc_inspection_results i ON ${urlMatch('i.url', 'u.url')} AND i.account_id = ?`;

    const totalRow = this.db
      .prepare(`SELECT COUNT(*) AS c ${joinSql} ${whereSql}`)
      .get(...args) as { c: number };

    const rowsDb = this.db
      .prepare(
        `SELECT u.url AS url, u.status_code AS status_code, ${selectCols}
         ${joinSql}
         ${whereSql}
         ORDER BY g.impressions DESC, u.url ASC
         LIMIT ? OFFSET ?`,
      )
      .all(...args, params.limit, params.offset) as unknown as Record<
      string,
      unknown
    >[];

    return { total: totalRow.c, rows: rowsDb.map(mapRow) };
  }

  /** Combined per-URL Analytics view for the detail panel. Four small
   *  lookups (GSC Search Analytics + GA4 + Yandex Metrica + GSC URL
   *  Inspection) keyed by the URL string. Returns null when none is
   *  present. */
  getUrlAnalytics(
    url: string,
    gscAccountId = '',
    ga4AccountId = '',
    metricaCounterId = '',
  ): UrlAnalyticsDetail | null {
    const g = this.db
      .prepare(
        `SELECT clicks, impressions, ctr, position, fetched_at
         FROM gsc_results WHERE url = ? AND account_id = ?`,
      )
      .get(url, gscAccountId) as
      | {
          clicks: number;
          impressions: number;
          ctr: number;
          position: number;
          fetched_at: string;
        }
      | undefined;
    const a = this.db
      .prepare(
        `SELECT sessions, users, pageviews, engagement_rate,
                avg_session_duration, fetched_at
         FROM ga4_results WHERE url = ? AND account_id = ?`,
      )
      .get(url, ga4AccountId) as
      | {
          sessions: number;
          users: number;
          pageviews: number;
          engagement_rate: number;
          avg_session_duration: number;
          fetched_at: string;
        }
      | undefined;
    const m = this.db
      .prepare(
        `SELECT pageviews, visits, users, search_visits, fetched_at
         FROM metrica_results WHERE url = ? AND account_id = ?`,
      )
      .get(url, metricaCounterId) as
      | {
          pageviews: number;
          visits: number;
          users: number;
          search_visits: number;
          fetched_at: string;
        }
      | undefined;
    const i = this.db
      .prepare(
        `SELECT verdict, coverage_state, robots_txt_state, indexing_state,
                last_crawl_time, google_canonical, user_canonical,
                mobile_verdict, amp_verdict, rich_results_verdict,
                status, error, fetched_at
         FROM gsc_inspection_results WHERE url = ? AND account_id = ?`,
      )
      .get(url, gscAccountId) as
      | {
          verdict: string | null;
          coverage_state: string | null;
          robots_txt_state: string | null;
          indexing_state: string | null;
          last_crawl_time: string | null;
          google_canonical: string | null;
          user_canonical: string | null;
          mobile_verdict: string | null;
          amp_verdict: string | null;
          rich_results_verdict: string | null;
          status: string;
          error: string | null;
          fetched_at: string;
        }
      | undefined;
    if (!g && !a && !m && !i) return null;
    return {
      url,
      gsc: g
        ? {
            clicks: g.clicks ?? 0,
            impressions: g.impressions ?? 0,
            ctr: g.ctr ?? 0,
            position: g.position ?? 0,
            fetchedAt: g.fetched_at,
          }
        : null,
      ga4: a
        ? {
            sessions: a.sessions ?? 0,
            users: a.users ?? 0,
            pageviews: a.pageviews ?? 0,
            engagementRate: a.engagement_rate ?? 0,
            avgSessionDuration: a.avg_session_duration ?? 0,
            fetchedAt: a.fetched_at,
          }
        : null,
      metrica: m
        ? {
            pageviews: m.pageviews ?? 0,
            visits: m.visits ?? 0,
            users: m.users ?? 0,
            searchVisits: m.search_visits ?? 0,
            fetchedAt: m.fetched_at,
          }
        : null,
      inspection: i
        ? {
            verdict: i.verdict,
            coverageState: i.coverage_state,
            robotsTxtState: i.robots_txt_state,
            indexingState: i.indexing_state,
            lastCrawlTime: i.last_crawl_time,
            googleCanonical: i.google_canonical,
            userCanonical: i.user_canonical,
            mobileVerdict: i.mobile_verdict,
            ampVerdict: i.amp_verdict,
            richResultsVerdict: i.rich_results_verdict,
            status: i.status === 'error' ? 'error' : 'ok',
            error: i.error,
            fetchedAt: i.fetched_at,
          }
        : null,
    };
  }

  /** Faz 7 — store one Search Console URL Inspection result. */
  upsertGscInspection(
    url: string,
    result: GscInspectionResult,
    accountId = '',
  ): void {
    this.db
      .prepare(
        `INSERT INTO gsc_inspection_results
           (url, account_id, verdict, coverage_state, robots_txt_state, indexing_state,
            last_crawl_time, google_canonical, user_canonical,
            mobile_verdict, amp_verdict, rich_results_verdict,
            status, error, fetched_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(url, account_id) DO UPDATE SET
           verdict = excluded.verdict,
           coverage_state = excluded.coverage_state,
           robots_txt_state = excluded.robots_txt_state,
           indexing_state = excluded.indexing_state,
           last_crawl_time = excluded.last_crawl_time,
           google_canonical = excluded.google_canonical,
           user_canonical = excluded.user_canonical,
           mobile_verdict = excluded.mobile_verdict,
           amp_verdict = excluded.amp_verdict,
           rich_results_verdict = excluded.rich_results_verdict,
           status = excluded.status,
           error = excluded.error,
           fetched_at = excluded.fetched_at`,
      )
      .run(
        url,
        accountId,
        result.verdict,
        result.coverageState,
        result.robotsTxtState,
        result.indexingState,
        result.lastCrawlTime,
        result.googleCanonical,
        result.userCanonical,
        result.mobileVerdict,
        result.ampVerdict,
        result.richResultsVerdict,
        result.status,
        result.error,
        result.fetchedAt,
      );
  }

  /**
   * GSC URLs that aren't in the crawl — the candidate set for "Crawl New
   * URLs Discovered In Google Search Console". A URL counts as missing
   * when it has no crawled `urls` row (or only an unfetched stub with a
   * null status). `matchSlash` / `matchCase` mirror Screaming Frog's
   * URL-matching options so a trailing-slash or case variant that IS in
   * the crawl doesn't get re-crawled as a phantom orphan. Returns the
   * original GSC URL strings, de-duplicated by their normalised form.
   */
  gscOrphanUrls(opts: {
    matchSlash: boolean;
    matchCase: boolean;
    accountId?: string;
  }): string[] {
    const gsc = this.db
      .prepare('SELECT url FROM gsc_results WHERE account_id = ?')
      .all(opts.accountId ?? '') as {
      url: string;
    }[];
    if (gsc.length === 0) return [];
    const crawled = this.db
      .prepare('SELECT url FROM urls WHERE status_code IS NOT NULL')
      .all() as { url: string }[];
    const norm = (u: string): string => {
      let s = u;
      if (opts.matchCase) s = s.toLowerCase();
      // Strip a single trailing slash so `/page` and `/page/` compare
      // equal (never empties — these are absolute URLs with a host).
      if (opts.matchSlash && s.endsWith('/')) s = s.slice(0, -1);
      return s;
    };
    const crawledSet = new Set(crawled.map((r) => norm(r.url)));
    const out: string[] = [];
    const seen = new Set<string>();
    for (const r of gsc) {
      const n = norm(r.url);
      if (crawledSet.has(n) || seen.has(n)) continue;
      seen.add(n);
      out.push(r.url);
    }
    return out;
  }

  /** Faz 7 — store one SEO authority provider result. The metrics blob
   *  is serialised as JSON since each provider's shape differs. */
  upsertSeoResult(
    url: string,
    provider: SeoProvider,
    metrics: SeoMetrics | null,
    status: 'ok' | 'error',
    error: string | null,
    fetchedAt: string,
  ): void {
    this.db
      .prepare(
        `INSERT INTO seo_results
           (url, provider, metrics, status, error, fetched_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(url, provider) DO UPDATE SET
           metrics = excluded.metrics,
           status = excluded.status,
           error = excluded.error,
           fetched_at = excluded.fetched_at`,
      )
      .run(
        url,
        provider,
        metrics === null ? null : JSON.stringify(metrics),
        status,
        error,
        fetchedAt,
      );
  }

  /** Faz 7 — candidate query for the SEO tab. Same shape as `queryAi`. */
  querySeo(params: {
    limit: number;
    offset: number;
    search?: string;
    provider: SeoProvider;
    filter?: 'all' | 'with-data' | 'without-data' | 'error';
  }): { rows: SeoRow[]; total: number } {
    const where: string[] = [
      "u.is_external = 0 AND u.content_kind = 'html'",
      'u.status_code >= 200 AND u.status_code < 300',
    ];
    const args: (string | number)[] = [params.provider];
    if (params.search) {
      where.push(urlMatchSql('u.url', params.search, 'contains', args));
    }
    const filter = params.filter ?? 'all';
    if (filter === 'with-data') {
      where.push("s.url IS NOT NULL AND s.status = 'ok'");
    } else if (filter === 'without-data') {
      where.push('s.url IS NULL');
    } else if (filter === 'error') {
      where.push("s.status = 'error'");
    }
    const whereSql = `WHERE ${where.join(' AND ')}`;
    const joinSql =
      'FROM urls u LEFT JOIN seo_results s ON s.url = u.url AND s.provider = ?';

    const totalRow = this.db
      .prepare(`SELECT COUNT(*) AS c ${joinSql} ${whereSql}`)
      .get(...args) as { c: number };

    const rowsDb = this.db
      .prepare(
        `SELECT u.id AS id, u.url AS url, u.status_code AS status_code,
                s.provider AS provider, s.metrics AS metrics,
                s.status AS status, s.error AS error,
                s.fetched_at AS fetched_at
         ${joinSql}
         ${whereSql}
         ORDER BY s.fetched_at DESC, u.url ASC
         LIMIT ? OFFSET ?`,
      )
      .all(...args, params.limit, params.offset) as unknown as Record<
      string,
      unknown
    >[];

    return {
      total: totalRow.c,
      rows: rowsDb.map((r) => {
        const fetchedAt = r['fetched_at'];
        const status = r['status'];
        let metrics: SeoMetrics | null = null;
        if (typeof r['metrics'] === 'string') {
          try {
            metrics = JSON.parse(r['metrics']) as SeoMetrics;
          } catch {
            metrics = null;
          }
        }
        const seo: SeoResult | null =
          typeof fetchedAt === 'string' && typeof status === 'string'
            ? {
                provider: r['provider'] as SeoProvider,
                metrics,
                status: status === 'error' ? 'error' : 'ok',
                error: (r['error'] as string | null) ?? null,
                fetchedAt,
              }
            : null;
        return {
          id: r['id'] as number,
          url: r['url'] as string,
          statusCode: (r['status_code'] as number | null) ?? null,
          seo,
        };
      }),
    };
  }

  /**
   * Faz 7 — wholesale-replace the stored GA4 data. Like the GSC pull,
   * each refresh is a snapshot for a date range so the old rows are
   * dropped and the new set inserted in one transaction.
   */
  replaceGa4Results(
    rows: {
      url: string;
      sessions: number;
      users: number;
      pageviews: number;
      engagementRate: number;
      avgSessionDuration: number;
    }[],
    fetchedAt: string,
    accountId = '',
  ): void {
    this.runInTransaction(() => {
      // Scoped to this account — see `replaceGscResults`.
      this.db.prepare('DELETE FROM ga4_results WHERE account_id = ?').run(accountId);
      const CHUNK = 400;
      for (let i = 0; i < rows.length; i += CHUNK) {
        const slice = rows.slice(i, i + CHUNK);
        const placeholders = slice.map(() => '(?, ?, ?, ?, ?, ?, ?, ?)').join(',');
        const args: (string | number)[] = [];
        for (const r of slice) {
          args.push(
            r.url,
            accountId,
            r.sessions,
            r.users,
            r.pageviews,
            r.engagementRate,
            r.avgSessionDuration,
            fetchedAt,
          );
        }
        this.db
          .prepare(
            `INSERT OR REPLACE INTO ga4_results
               (url, account_id, sessions, users, pageviews, engagement_rate,
                avg_session_duration, fetched_at)
             VALUES ${placeholders}`,
          )
          .run(...args);
      }
    });
  }

  /**
   * Yandex Metrica — wholesale-replace the stored rows of one counter.
   * Each pull is a snapshot for a date range, so the counter's old rows
   * are dropped and the new set inserted in one transaction. `rows` must
   * already be crawl-normalised (one row per `normalizeUrl` form).
   */
  replaceMetricaResults(
    rows: {
      url: string;
      pageviews: number;
      visits: number;
      users: number;
      searchVisits: number;
    }[],
    fetchedAt: string,
    counterId: string,
    /** Fetch meta JSON, written in the same transaction so rows and their
     *  description can't disagree. */
    metaJson?: string,
  ): void {
    this.runInTransaction(() => {
      this.db.prepare('DELETE FROM metrica_results WHERE account_id = ?').run(counterId);
      if (metaJson !== undefined) this.setMeta(`metricaFetchMeta:${counterId}`, metaJson);
      const CHUNK = 400;
      for (let i = 0; i < rows.length; i += CHUNK) {
        const slice = rows.slice(i, i + CHUNK);
        const placeholders = slice.map(() => '(?, ?, ?, ?, ?, ?, ?)').join(',');
        const args: (string | number)[] = [];
        for (const r of slice) {
          args.push(
            r.url,
            counterId,
            r.pageviews,
            r.visits,
            r.users,
            r.searchVisits,
            fetchedAt,
          );
        }
        this.db
          .prepare(
            `INSERT OR REPLACE INTO metrica_results
               (url, account_id, pageviews, visits, users, search_visits, fetched_at)
             VALUES ${placeholders}`,
          )
          .run(...args);
      }
    });
  }

  /**
   * Yandex Metrica — candidate query for the Metrica tab. Crawled internal
   * HTML pages left-joined with one counter's stored metrics, ordered by
   * pageviews desc. The default view keeps to 2xx pages like the GA4 tab;
   * `non200-with-traffic` deliberately looks at everything else.
   *
   * `without-data` and `indexable-no-visits` read a missing row as zero
   * traffic, which only holds after a complete, unsampled pull. Without
   * one they return nothing plus a `notice` code saying why.
   */
  queryMetrica(params: {
    limit: number;
    offset: number;
    search?: string;
    filter?:
      | 'all'
      | 'with-data'
      | 'without-data'
      | 'indexable-no-visits'
      | 'non200-with-traffic';
    counterId?: string;
  }): { rows: MetricaRow[]; total: number; notice: MetricaNotice | null } {
    const filter = params.filter ?? 'all';
    const limit = Math.min(Math.max(Math.trunc(Number(params.limit)) || 0, 1), 1000);
    const offset = Math.max(Math.trunc(Number(params.offset)) || 0, 0);
    if (filter === 'without-data' || filter === 'indexable-no-visits') {
      type PullFlags = { truncated?: unknown; sampled?: unknown };
      let meta: PullFlags | null = null;
      try {
        const raw = params.counterId
          ? this.getMeta(`metricaFetchMeta:${params.counterId}`)
          : null;
        meta = raw ? (JSON.parse(raw) as PullFlags) : null;
      } catch {
        meta = null;
      }
      const notice: MetricaNotice | null = !meta
        ? 'no-pull'
        : meta.truncated === true
          ? 'truncated'
          : meta.sampled === true
            ? 'sampled'
            : null;
      if (notice) return { rows: [], total: 0, notice };
    }
    const where: string[] = ["u.is_external = 0 AND u.content_kind = 'html'"];
    if (filter === 'non200-with-traffic') {
      where.push('u.status_code IS NOT NULL');
      where.push('(u.status_code < 200 OR u.status_code >= 300)');
      where.push('(m.pageviews > 0 OR m.visits > 0)');
    } else {
      where.push('u.status_code >= 200 AND u.status_code < 300');
    }
    // The counter placeholder sits in the JOIN, ahead of the WHERE args.
    const args: (string | number)[] = [params.counterId ?? ''];
    if (params.search) {
      where.push(urlMatchSql('u.url', params.search, 'contains', args));
    }
    if (filter === 'with-data') where.push('m.url IS NOT NULL');
    else if (filter === 'without-data') where.push('m.url IS NULL');
    else if (filter === 'indexable-no-visits') {
      where.push("u.indexability = 'indexable'");
      where.push('COALESCE(m.visits, 0) = 0');
    }
    const whereSql = `WHERE ${where.join(' AND ')}`;
    const joinSql =
      'FROM urls u LEFT JOIN metrica_results m ON m.url = u.url AND m.account_id = ?';

    const totalRow = this.db
      .prepare(`SELECT COUNT(*) AS c ${joinSql} ${whereSql}`)
      .get(...args) as { c: number };

    const rowsDb = this.db
      .prepare(
        `SELECT u.id AS id, u.url AS url, u.status_code AS status_code,
                u.indexability AS indexability,
                m.pageviews AS pageviews, m.visits AS visits,
                m.users AS users, m.search_visits AS search_visits,
                m.fetched_at AS fetched_at
         ${joinSql}
         ${whereSql}
         ORDER BY m.pageviews DESC, u.url ASC
         LIMIT ? OFFSET ?`,
      )
      .all(...args, limit, offset) as unknown as Record<
      string,
      unknown
    >[];

    return {
      total: totalRow.c,
      rows: rowsDb.map((r) => {
        const fetchedAt = r['fetched_at'];
        return {
          id: r['id'] as number,
          url: r['url'] as string,
          statusCode: (r['status_code'] as number | null) ?? null,
          indexability: (r['indexability'] as string | null) ?? null,
          metrica:
            typeof fetchedAt === 'string'
              ? {
                  pageviews: (r['pageviews'] as number | null) ?? 0,
                  visits: (r['visits'] as number | null) ?? 0,
                  users: (r['users'] as number | null) ?? 0,
                  searchVisits: (r['search_visits'] as number | null) ?? 0,
                  fetchedAt,
                }
              : null,
        };
      }),
      notice: null,
    };
  }

  /**
   * Faz 7 — candidate query for the GA4 tab. Crawled internal HTML 2xx
   * pages left-joined with their stored GA4 metrics, ordered by
   * pageviews desc so the highest-traffic pages surface first.
   */
  queryGa4(params: {
    limit: number;
    offset: number;
    search?: string;
    filter?: 'all' | 'with-data' | 'without-data';
    accountId?: string;
  }): { rows: Ga4Row[]; total: number } {
    const where: string[] = [
      "u.is_external = 0 AND u.content_kind = 'html'",
      'u.status_code >= 200 AND u.status_code < 300',
    ];
    // The account placeholder sits in the JOIN, ahead of the WHERE args.
    const args: (string | number)[] = [params.accountId ?? ''];
    if (params.search) {
      where.push(urlMatchSql('u.url', params.search, 'contains', args));
    }
    const filter = params.filter ?? 'all';
    if (filter === 'with-data') where.push('a.url IS NOT NULL');
    else if (filter === 'without-data') where.push('a.url IS NULL');
    const whereSql = `WHERE ${where.join(' AND ')}`;
    const joinSql =
      'FROM urls u LEFT JOIN ga4_results a ON a.url = u.url AND a.account_id = ?';

    const totalRow = this.db
      .prepare(`SELECT COUNT(*) AS c ${joinSql} ${whereSql}`)
      .get(...args) as { c: number };

    const rowsDb = this.db
      .prepare(
        `SELECT u.id AS id, u.url AS url, u.status_code AS status_code,
                a.sessions AS sessions, a.users AS users,
                a.pageviews AS pageviews,
                a.engagement_rate AS engagement_rate,
                a.avg_session_duration AS avg_session_duration,
                a.fetched_at AS fetched_at
         ${joinSql}
         ${whereSql}
         ORDER BY a.pageviews DESC, u.url ASC
         LIMIT ? OFFSET ?`,
      )
      .all(...args, params.limit, params.offset) as unknown as Record<
      string,
      unknown
    >[];

    return {
      total: totalRow.c,
      rows: rowsDb.map((r) => {
        const fetchedAt = r['fetched_at'];
        return {
          id: r['id'] as number,
          url: r['url'] as string,
          statusCode: (r['status_code'] as number | null) ?? null,
          ga4:
            typeof fetchedAt === 'string'
              ? {
                  sessions: (r['sessions'] as number | null) ?? 0,
                  users: (r['users'] as number | null) ?? 0,
                  pageviews: (r['pageviews'] as number | null) ?? 0,
                  engagementRate: (r['engagement_rate'] as number | null) ?? 0,
                  avgSessionDuration:
                    (r['avg_session_duration'] as number | null) ?? 0,
                  fetchedAt,
                }
              : null,
        };
      }),
    };
  }

  /**
   * Faz 7 — store one AI run result. Keyed by (url, provider); re-running
   * a prompt for the same page on the same provider overwrites the prior
   * row so the user always sees the latest answer.
   */
  upsertAiResult(
    url: string,
    provider: AiProvider,
    model: string,
    response: string,
    tokensIn: number | null,
    tokensOut: number | null,
    status: 'ok' | 'error',
    error: string | null,
    fetchedAt: string,
  ): void {
    this.db
      .prepare(
        `INSERT INTO ai_results
           (url, provider, model, response, tokens_in, tokens_out,
            status, error, fetched_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(url, provider) DO UPDATE SET
           model = excluded.model,
           response = excluded.response,
           tokens_in = excluded.tokens_in,
           tokens_out = excluded.tokens_out,
           status = excluded.status,
           error = excluded.error,
           fetched_at = excluded.fetched_at`,
      )
      .run(
        url,
        provider,
        model,
        response,
        tokensIn,
        tokensOut,
        status,
        error,
        fetchedAt,
      );
  }

  /**
   * Faz 7 — context fed into AI prompt substitution. The `body` column
   * is the (optional) full-text snapshot stored when `bodySnapshot` is
   * enabled — null when crawling skipped the body capture for this page.
   */
  getAiContext(url: string): {
    url: string;
    title: string | null;
    metaDescription: string | null;
    h1: string | null;
    body: string | null;
  } | null {
    const row = this.db
      .prepare(
        `SELECT u.url AS url, u.title AS title,
                u.meta_description AS meta_description,
                u.h1 AS h1, s.body AS body
         FROM urls u
         LEFT JOIN url_sources s ON s.url_id = u.id
         WHERE u.url = ?`,
      )
      .get(url) as
      | {
          url: string;
          title: string | null;
          meta_description: string | null;
          h1: string | null;
          body: string | Uint8Array | null;
        }
      | undefined;
    if (!row) return null;
    return {
      url: row.url,
      title: row.title,
      metaDescription: row.meta_description,
      h1: row.h1,
      body: this.bodies.unpack(row.body),
    };
  }

  /**
   * Faz 7 — candidate query for the AI tab. Crawled internal HTML 2xx
   * pages left-joined with the latest AI result for the requested
   * provider; the filter narrows to with-data / without-data / error.
   */
  queryAi(params: {
    limit: number;
    offset: number;
    search?: string;
    provider: AiProvider;
    filter?: 'all' | 'with-data' | 'without-data' | 'error';
  }): { rows: AiRow[]; total: number } {
    const where: string[] = [
      "u.is_external = 0 AND u.content_kind = 'html'",
      'u.status_code >= 200 AND u.status_code < 300',
    ];
    const args: (string | number)[] = [params.provider];
    if (params.search) {
      where.push(urlMatchSql('u.url', params.search, 'contains', args));
    }
    const filter = params.filter ?? 'all';
    if (filter === 'with-data') {
      where.push("a.url IS NOT NULL AND a.status = 'ok'");
    } else if (filter === 'without-data') {
      where.push('a.url IS NULL');
    } else if (filter === 'error') {
      where.push("a.status = 'error'");
    }
    const whereSql = `WHERE ${where.join(' AND ')}`;
    const joinSql =
      'FROM urls u LEFT JOIN ai_results a ON a.url = u.url AND a.provider = ?';

    const totalRow = this.db
      .prepare(`SELECT COUNT(*) AS c ${joinSql} ${whereSql}`)
      .get(...args) as { c: number };

    const rowsDb = this.db
      .prepare(
        `SELECT u.id AS id, u.url AS url, u.status_code AS status_code,
                a.provider AS provider, a.model AS model,
                a.response AS response,
                a.tokens_in AS tokens_in, a.tokens_out AS tokens_out,
                a.status AS status, a.error AS error,
                a.fetched_at AS fetched_at
         ${joinSql}
         ${whereSql}
         ORDER BY a.fetched_at DESC, u.url ASC
         LIMIT ? OFFSET ?`,
      )
      .all(...args, params.limit, params.offset) as unknown as Record<
      string,
      unknown
    >[];

    return {
      total: totalRow.c,
      rows: rowsDb.map((r) => {
        const fetchedAt = r['fetched_at'];
        const status = r['status'];
        const ai: AiResult | null =
          typeof fetchedAt === 'string' && typeof status === 'string'
            ? {
                provider: r['provider'] as AiProvider,
                model: (r['model'] as string | null) ?? '',
                response: (r['response'] as string | null) ?? '',
                tokensIn: (r['tokens_in'] as number | null) ?? null,
                tokensOut: (r['tokens_out'] as number | null) ?? null,
                status: status === 'error' ? 'error' : 'ok',
                error: (r['error'] as string | null) ?? null,
                fetchedAt,
              }
            : null;
        return {
          id: r['id'] as number,
          url: r['url'] as string,
          statusCode: (r['status_code'] as number | null) ?? null,
          ai,
        };
      }),
    };
  }

  /** True when the project has any per-usage image rows. Current crawls
   *  always populate `image_usages`; only pre-per-usage legacy projects
   *  don't, and those fall back to the deduped per-image view. */
  /** Real `urls` columns, read once per instance — the sort allowlist. */
  private urlSortColumnsCache: Set<string> | null = null;

  private urlSortColumns(): ReadonlySet<string> {
    if (!this.urlSortColumnsCache) {
      const cols = this.db.prepare('PRAGMA table_info(urls)').all() as unknown as {
        name: string;
      }[];
      this.urlSortColumnsCache = new Set(cols.map((c) => c.name));
    }
    return this.urlSortColumnsCache;
  }

  private hasImageUsages(): boolean {
    return (
      (this.db.prepare('SELECT EXISTS(SELECT 1 FROM image_usages) AS e').get() as {
        e: number;
      }).e === 1
    );
  }

  queryImages(params: {
    limit: number;
    offset: number;
    search?: string;
    missingAltOnly?: boolean;
    emptyAltOnly?: boolean;
    missingTitleOnly?: boolean;
    duplicateAltOnly?: boolean;
    internalOnly?: boolean;
    minByteSize?: number;
    sortBy?: ImagesSortKey;
    sortDir?: 'asc' | 'desc';
  }): { rows: ImageRow[]; total: number } {
    // Per-usage view: one row per (image, page) so alt / missing / empty is
    // accurate per page. An image with alt on one page and none on another
    // becomes two rows — the alt'd one is NOT in Missing Alt, the bare one
    // IS — which is what the sidebar count reflects too. Legacy projects
    // with no `image_usages` fall back to the deduped per-image path below.
    //
    // Sorting is done here, not in the renderer: the tab loads one page of
    // rows, and ordering that page client-side only ever sorted whichever
    // 5 000 rows the default order happened to return first.
    const minBytes = minByteFilter(params.minByteSize);
    if (this.hasImageUsages()) {
      const where: string[] = [];
      const args: (string | number)[] = [];
      if (params.internalOnly) where.push('i.is_internal = 1');
      if (params.missingAltOnly) where.push('iu.alt IS NULL AND iu.is_variant = 0');
      if (params.emptyAltOnly) where.push("iu.alt = '' AND iu.is_variant = 0");
      if (params.missingTitleOnly) where.push('iu.has_title = 0 AND iu.is_variant = 0');
      if (params.duplicateAltOnly) where.push(USAGE_DUPLICATE_ALT_PREDICATE);
      if (params.search) {
        const srcSql = urlMatchSql('i.src', params.search, 'contains', args);
        const altSql = textMatchSql('iu.alt', params.search, 'contains', args);
        where.push(`(${srcSql} OR ${altSql})`);
      }
      // The size filter has to see the same expression the SELECT exposes,
      // so both the count and the page agree on which rows qualify.
      if (minBytes !== null) {
        where.push(`${IMAGE_BYTE_SIZE_SQL} >= ?`);
        args.push(minBytes);
      }
      const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const total = (
        this.db
          .prepare(
            `SELECT COUNT(*) AS c
               FROM image_usages iu
               JOIN images i ON iu.image_id = i.id
               ${IMAGE_SIZE_JOIN_SQL}
               ${whereSql}`,
          )
          .get(...args) as { c: number }
      ).c;
      const rows = this.db
        .prepare(
          `SELECT i.id, i.src, iu.alt AS alt, i.width, i.height, i.is_internal,
                  i.occurrences, u.url AS from_url, iu.from_url_id AS from_url_id,
                  ${IMAGE_BYTE_SIZE_SQL} AS byte_size, iu.is_variant AS is_variant
             FROM image_usages iu
             JOIN images i ON iu.image_id = i.id
             LEFT JOIN urls u ON iu.from_url_id = u.id
             ${IMAGE_SIZE_JOIN_SQL}
             ${whereSql}
            ${imageOrderBy(params.sortBy, params.sortDir, false)}
            LIMIT ? OFFSET ?`,
        )
        .all(...args, params.limit, params.offset) as unknown as (ImageRowDb & {
        from_url: string | null;
        from_url_id: number | null;
        is_variant: number | null;
      })[];
      return {
        total,
        rows: rows.map((r) => ({
          id: r.id,
          src: r.src,
          alt: r.alt,
          width: r.width,
          height: r.height,
          isInternal: r.is_internal === 1,
          occurrences: r.occurrences,
          fromUrl: r.from_url ?? null,
          fromUrlId: r.from_url_id ?? null,
          byteSize: r.byte_size ?? null,
          isVariant: r.is_variant === 1,
        })),
      };
    }

    // Legacy fallback — per distinct image (no usage rows to expand).
    // `occurrences = 0` rows are probe-only share-card images, not page images.
    const where: string[] = ['i.occurrences > 0'];
    const args: (string | number)[] = [];
    if (params.internalOnly) where.push('i.is_internal = 1');
    if (params.missingAltOnly) where.push('i.alt IS NULL');
    if (params.emptyAltOnly) where.push("i.alt = ''");
    // Legacy projects without usage rows never recorded titles.
    if (params.missingTitleOnly) where.push('0');
    if (params.duplicateAltOnly) where.push(DUPLICATE_ALT_PREDICATE);
    if (params.search) {
      const srcSql = urlMatchSql('i.src', params.search, 'contains', args);
      const altSql = textMatchSql('i.alt', params.search, 'contains', args);
      where.push(`(${srcSql} OR ${altSql})`);
    }
    if (minBytes !== null) {
      where.push(`${IMAGE_BYTE_SIZE_SQL} >= ?`);
      args.push(minBytes);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = (
      this.db
        .prepare(
          `SELECT COUNT(*) AS c FROM images i ${IMAGE_SIZE_JOIN_SQL} ${whereSql}`,
        )
        .get(...args) as { c: number }
    ).c;
    const rows = this.db
      .prepare(
        `SELECT i.*, ${IMAGE_BYTE_SIZE_SQL} AS byte_size
           FROM images i ${IMAGE_SIZE_JOIN_SQL} ${whereSql}
           ${imageOrderBy(params.sortBy, params.sortDir, true)}
           LIMIT ? OFFSET ?`,
      )
      .all(...args, params.limit, params.offset) as unknown as ImageRowDb[];
    return {
      total,
      rows: rows.map((r) => ({
        id: r.id,
        src: r.src,
        alt: r.alt,
        width: r.width,
        height: r.height,
        isInternal: r.is_internal === 1,
        occurrences: r.occurrences,
        fromUrl: null,
        fromUrlId: null,
        byteSize: r.byte_size ?? null,
      })),
    };
  }

  queryUrls(params: {
    limit: number;
    offset: number;
    category?: UrlCategory;
    search?: string;
    sortBy?: string;
    sortDir?: 'asc' | 'desc';
    filter?: AdvancedFilter;
  }): { rows: CrawlUrlRow[]; total: number } {
    const { whereSql, args } = buildUrlsWhere({
      category: params.category ?? 'all',
      search: params.search,
      filter: params.filter,
      disabledIssues: this.getDisabledIssues(),
      severityOverrides: this.getIssueSeverityOverrides(),
    });
    const sortCol = validSortColumn(params.sortBy, this.urlSortColumns());
    const sortDir = params.sortDir === 'desc' ? 'DESC' : 'ASC';
    // Server-side clamp — this method is reachable from the renderer
    // and the MCP bridge, so the limit can't be trusted to be sane. A
    // runaway limit here materialises the whole table in one `.all()`;
    // 10K rows is comfortably above every legitimate caller (virtual
    // table chunks are ≤2K, MCP selection resolution caps at 5K).
    // Callers that genuinely need the full table stream it through
    // `iterateUrlsByCategory` instead.
    const limit = Math.max(1, Math.min(10_000, Math.floor(params.limit) || 1));
    const offset = Math.max(0, Math.floor(params.offset) || 0);

    const totalRow = this.db
      .prepare(`SELECT COUNT(*) AS c FROM urls ${whereSql}`)
      .get(...args) as { c: number };

    // Tie-break on id so pagination is deterministic for equal sort values.
    const tieBreak = sortCol === 'id' ? '' : `, id ${sortDir}`;
    const orderSql = `ORDER BY ${sortCol} ${sortDir}${tieBreak}`;
    // Pick the page's ids first, then read only those rows. Sorting
    // `SELECT *` pushes all ~200 columns of every row up to the offset
    // through the sorter: scrolled near the end of a sorted 64k-row table,
    // each 500-row chunk took 0.9 s that way and takes 0.12 s this way.
    const rowsDb = this.db
      .prepare(
        `SELECT * FROM urls
          WHERE id IN (SELECT id FROM urls ${whereSql} ${orderSql} LIMIT ? OFFSET ?)
          ${orderSql}`,
      )
      .all(...args, limit, offset) as unknown as UrlRowDb[];

    return { rows: rowsDb.map(this.rowFromDb), total: totalRow.c };
  }

  /**
   * Per-instance cache of compiled `SELECT COUNT(*) … WHERE <clause>`
   * statements. Only the single-clause fallback path uses it now (a
   * caller asking for one counter outside a batch); the batched path
   * compiles a single combined statement instead.
   */
  private readonly countWhereStmtCache = new Map<string, StatementSync>();
  /** Same idea for the standalone scalar sub-counts (images, sitemap). */
  private readonly scalarStmtCache = new Map<string, StatementSync>();

  /**
   * The overview aggregate used to fire ~150 separate
   * `SELECT COUNT(*) FROM urls WHERE <clause>` statements — one table
   * scan each. At 200k URLs that is ~30M row visits per sidebar tick,
   * and it pinned a reader worker for 60–250 s at a time on real
   * crawls, which in turn starved every other UI query queued behind
   * it.
   *
   * Every one of those clauses shares the same `FROM urls`, so they
   * fold into ONE statement:
   *
   *   SELECT SUM(CASE WHEN (<clause0>) THEN 1 ELSE 0 END) AS c0,
   *          SUM(CASE WHEN (<clause1>) THEN 1 ELSE 0 END) AS c1, …
   *     FROM urls
   *
   * — a single scan that evaluates every predicate per row. The numbers
   * are identical by construction: a clause evaluating to NULL yields 0
   * under `CASE WHEN` exactly as `WHERE` excludes the row, and the
   * correlated `EXISTS` sub-selects still short-circuit behind their
   * cheap `is_external` / `content_kind` guards, so they are reached for
   * the same rows as before.
   *
   * The clause list is discovered once by running the builder in
   * "collect" mode, where every DB read is skipped and `countUrlsWhere`
   * only records its clause. The set is static for the lifetime of the
   * instance, so the combined statement is compiled once as well.
   */
  private overviewClauses: string[] | null = null;
  /**
   * The batch is split in two rather than run as one statement over the
   * whole table. ~150 of the counters begin with the same
   * `INTERNAL_HTML_SCOPE` prefix, so that prefix is hoisted into a
   * `WHERE` and those counters only ever visit internal HTML rows —
   * on a 200k-URL project that is 37k rows instead of 200k. The
   * remaining handful (response-code / security / external buckets)
   * genuinely span every row and keep their own full-table pass, which
   * still beats running them as individual indexed counts.
   */
  private overviewScopedStmt: StatementSync | null = null;
  private overviewScopedClauses: string[] = [];
  private overviewGlobalStmt: StatementSync | null = null;
  private overviewGlobalClauses: string[] = [];
  /** Non-null only while the collect pass runs; receives every clause. */
  private overviewCollect: Set<string> | null = null;
  /** Results of the batch for the call in progress, keyed by clause. */
  private overviewBatch: Map<string, number> | null = null;

  /**
   * `SELECT COUNT(*) FROM urls WHERE <clause>` — served from the active
   * batch when there is one, recorded and stubbed during collection,
   * and executed on its own otherwise.
   */
  private countUrlsWhere(clause: string): number {
    if (this.overviewCollect) {
      this.overviewCollect.add(clause);
      return 0;
    }
    const batched = this.overviewBatch?.get(clause);
    if (batched !== undefined) return batched;
    let stmt = this.countWhereStmtCache.get(clause);
    if (!stmt) {
      stmt = this.db.prepare(`SELECT COUNT(*) AS c FROM urls WHERE ${clause}`);
      this.countWhereStmtCache.set(clause, stmt);
    }
    return (stmt.get() as { c: number }).c;
  }

  /**
   * One-row scalar count against a table other than `urls` (so it can't
   * join the batch). Skipped during the collect pass, cached otherwise.
   */
  private scalarCount(sql: string): number {
    if (this.overviewCollect) return 0;
    let stmt = this.scalarStmtCache.get(sql);
    if (!stmt) {
      stmt = this.db.prepare(sql);
      this.scalarStmtCache.set(sql, stmt);
    }
    return Number((stmt.get() as { c: number | null }).c ?? 0);
  }

  /** Discover the clause set (once) and run the two combined scans. */
  private runOverviewBatch(): void {
    if (!this.overviewClauses) {
      const collect = new Set<string>();
      this.overviewCollect = collect;
      try {
        this.buildOverviewCounts();
      } finally {
        this.overviewCollect = null;
      }
      this.overviewClauses = [...collect];
      this.overviewScopedClauses = this.overviewClauses.filter((c) =>
        c.startsWith(INTERNAL_HTML_SCOPE),
      );
      this.overviewGlobalClauses = this.overviewClauses.filter(
        (c) => !c.startsWith(INTERNAL_HTML_SCOPE),
      );
    }
    if (this.overviewClauses.length === 0) return;
    const projection = (clauses: string[]): string =>
      clauses
        .map((c, i) => `SUM(CASE WHEN (${c}) THEN 1 ELSE 0 END) AS c${i}`)
        .join(', ');
    // `A AND B` counted over every row is the same as `B` counted over
    // the rows where `A` holds, so dropping the hoisted prefix from each
    // clause is an identity, not an approximation.
    const withoutScope = (c: string): string =>
      c.slice(INTERNAL_HTML_SCOPE.length).replace(/^\s*AND\s+/, '') || '1 = 1';

    const batch = new Map<string, number>();
    const collectInto = (
      stmt: StatementSync,
      clauses: string[],
    ): void => {
      const row = stmt.get() as Record<string, number | null>;
      for (let i = 0; i < clauses.length; i++) {
        batch.set(clauses[i]!, Number(row[`c${i}`] ?? 0));
      }
    };

    if (this.overviewScopedClauses.length > 0) {
      if (!this.overviewScopedStmt) {
        this.overviewScopedStmt = this.db.prepare(
          `SELECT ${projection(this.overviewScopedClauses.map(withoutScope))} ` +
            `FROM urls WHERE ${INTERNAL_HTML_SCOPE}`,
        );
      }
      collectInto(this.overviewScopedStmt, this.overviewScopedClauses);
    }
    if (this.overviewGlobalClauses.length > 0) {
      if (!this.overviewGlobalStmt) {
        this.overviewGlobalStmt = this.db.prepare(
          `SELECT ${projection(this.overviewGlobalClauses)} FROM urls`,
        );
      }
      collectInto(this.overviewGlobalStmt, this.overviewGlobalClauses);
    }
    this.overviewBatch = batch;
  }

  /**
   * Synchronous `getOverviewCounts`. Kept for back-compat callers (CLI,
   * tests, code paths that aren't latency-sensitive). The desktop main
   * process should prefer `getOverviewCountsAsync`, which yields to the
   * event loop before the scan so the renderer's input IPC keeps
   * draining.
   */
  getOverviewCounts(): OverviewCounts {
    this.runOverviewBatch();
    try {
      return this.buildOverviewCounts();
    } finally {
      this.overviewBatch = null;
    }
  }

  private buildOverviewCounts(): OverviewCounts {
    const countWhere = (clause: string): number => this.countUrlsWhere(clause);
    const groupByInternal = (col: string): Record<string, number> => {
      const out: Record<string, number> = {};
      if (this.overviewCollect) return out;
      for (const r of this.db
        .prepare(
          `SELECT ${col} AS k, COUNT(*) AS c FROM urls WHERE is_external = 0 GROUP BY ${col}`,
        )
        .all() as unknown as { k: string; c: number }[]) {
        out[r.k] = r.c;
      }
      return out;
    };
    // Count a sidebar node through the *same* predicate its click applies.
    // These counters used to carry their own hand-written WHERE clauses,
    // which had silently drifted from `categoryWhereClause`: the sidebar
    // scoped Response Codes / Security / Indexability to internal URLs
    // while the filter didn't, so "Success (2xx) 7,327" opened a table of
    // 7,329 rows. Deriving the count from the clause makes the number and
    // the row set the same query by construction.
    const disabledIssues = this.getDisabledIssues();
    const countCategory = (cat: UrlCategory): number => {
      const clause = categoryWhereClause(cat, disabledIssues, this.getIssueSeverityOverrides());
      return countWhere(clause ?? '1 = 1');
    };

    const totalInternalUrls = countWhere('is_external = 0');
    const totalExternalUrls = countWhere('is_external = 1');
    const internalKinds = groupByInternal('content_kind');
    // Headline indexability reflects PAGES only (content_kind = 'html').
    // Resources (image/css/js/font) are all `indexable` with a 2xx status,
    // so without this guard they would inflate the "Indexable URLs" stat.
    // The page-only scope lives in `categoryWhereClause` so the Directives
    // tab shows exactly the rows this headline counts.
    const totalIndexable = countCategory('indexability:indexable');
    const totalNonIndexable = countCategory('indexability:non-indexable');
    // Probe-only rows (share-card images, `occurrences = 0`) aren't on any page.
    const totalImages = this.scalarCount('SELECT COUNT(*) AS c FROM images WHERE occurrences > 0');
    const botBlocked = countCategory('status:bot-blocked');
    // The banner is about the site being crawled. An external page behind
    // a bot wall (52 fandom.com links on one crawl) is that site's business
    // and must not read as "your crawl is being blocked"; the Response
    // Codes row above keeps externals, like its siblings.
    const botBlockedInternal = countWhere("is_external = 0 AND indexability = 'unknown:bot-blocked'");

    return {
      summary: {
        totalInternalUrls,
        totalIndexable,
        totalNonIndexable,
        totalExternalUrls,
        totalImages,
      },
      internal: {
        all: totalInternalUrls,
        html: internalKinds['html'] ?? 0,
        js: internalKinds['js'] ?? 0,
        css: internalKinds['css'] ?? 0,
        image: internalKinds['image'] ?? 0,
        pdf: internalKinds['pdf'] ?? 0,
        font: internalKinds['font'] ?? 0,
        other: internalKinds['other'] ?? 0,
      },
      external: {
        all: totalExternalUrls,
        html: countWhere("is_external = 1 AND content_kind = 'html'"),
        other: countWhere("is_external = 1 AND content_kind != 'html'"),
      },
      // Response Codes covers every URL the crawl touched, external
      // included — that group is how a user finds a broken outbound link,
      // and the External tab keeps its own separate view.
      responseCodes: {
        all: countCategory('all'),
        blockedRobots: countCategory('status:blocked-robots'),
        botBlocked,
        noResponse: countCategory('status:no-response'),
        success2xx: countCategory('status:2xx'),
        redirect3xx: countCategory('status:3xx'),
        clientError4xx: countCategory('status:4xx'),
        serverError5xx: countCategory('status:5xx'),
      },
      security: {
        https: countCategory('security:https'),
        http: countCategory('security:http'),
      },
      indexability: {
        indexable: totalIndexable,
        nonIndexable: totalNonIndexable,
        noindex: countCategory('indexability:noindex'),
        canonicalised: countCategory('indexability:canonicalised'),
        blockedRobots: countCategory('indexability:blocked-robots'),
      },
      issues: this.silenceDisabledIssues(this.getIssuesCounts()),
      site: {
        soft404Probe: this.readSoft404Probe(),
        botBlocked:
          botBlockedInternal > 0
            ? { count: botBlockedInternal, sample: this.botBlockedSample() }
            : null,
      },
    };
  }

  /** What answered for one bot-blocked internal URL — e.g. "Cloudflare challenge (HTTP 403)". */
  private botBlockedSample(): string | null {
    if (this.overviewCollect) return null;
    const row = this.db
      .prepare(
        `SELECT status_text AS s FROM urls
          WHERE is_external = 0 AND indexability = 'unknown:bot-blocked'
            AND status_text IS NOT NULL LIMIT 1`,
      )
      .get() as { s: string } | undefined;
    return row?.s ?? null;
  }

  private readSoft404Probe(): Soft404ProbeResult | null {
    const raw = this.getMeta(SOFT404_PROBE_META_KEY);
    if (!raw) return null;
    try {
      const v = JSON.parse(raw) as Partial<Soft404ProbeResult>;
      if (typeof v.url !== 'string' || typeof v.status !== 'number') return null;
      return { url: v.url, status: v.status, finalUrl: typeof v.finalUrl === 'string' ? v.finalUrl : null };
    } catch {
      return null;
    }
  }

  private getIssuesCounts(): OverviewCounts['issues'] {
    const countWhere = (clause: string): number => this.countUrlsWhere(clause);
    // Materialised counters fan-out (I-3). Heavy issue checks read
    // from `urls_issues` instead of running their own correlated
    // subquery on every sidebar tick.
    const issueCounts = this.overviewCollect ? null : this.getIssueCounts();
    const issueCount = (key: string): number => issueCounts?.get(key) ?? 0;
    // Common prefix for all issue checks — only crawled internal HTML pages
    // are eligible (is_external = 0, content_kind = 'html').
    const html = INTERNAL_HTML_SCOPE;
    // Stricter prefix for on-page-element "missing" checks: also require a
    // 2xx response so redirects / error pages (which never carry these
    // elements) aren't flagged as "missing".
    const indexable = INDEXABLE_HTML_SCOPE;
    const dup = (col: string): number =>
      this.scalarCount(
        `SELECT COALESCE(SUM(c), 0) AS c FROM (
           SELECT COUNT(*) AS c FROM urls
           WHERE ${html} AND ${col} IS NOT NULL AND ${col} != ''
           GROUP BY ${col} HAVING c > 1
         )`,
      );
    return {
      titleMissing: countWhere(`${indexable} AND (title IS NULL OR title = '')`),
      titleTooLong: countWhere(`${html} AND title_length > 60`),
      titleTooShort: countWhere(`${html} AND title_length > 0 AND title_length < 30`),
      titleDuplicate: dup('title'),
      metaMissing: countWhere(
        `${indexable} AND (meta_description IS NULL OR meta_description = '')`,
      ),
      metaTooLong: countWhere(`${html} AND meta_description_length > 160`),
      metaTooShort: countWhere(
        `${html} AND meta_description_length > 0 AND meta_description_length < 120`,
      ),
      metaDuplicate: dup('meta_description'),
      h1Missing: countWhere(`${indexable} AND (h1 IS NULL OR h1 = '')`),
      h1Duplicate: dup('h1'),
      h1Multiple: countWhere(`${html} AND h1_count > 1`),
      headingSkippedLevel: countWhere(
        `${html} AND heading_order_violations > 0`,
      ),
      multipleCanonicals: countWhere(`${html} AND canonical_count > 1`),
      canonicalMissing: countWhere(
        `${html} AND status_code >= 200 AND status_code < 300
         AND (canonical IS NULL OR canonical = '')
         AND (canonical_http IS NULL OR canonical_http = '')`,
      ),
      canonicalSelfReferencing: countWhere(
        `${html} AND canonical IS NOT NULL AND ${CANONICAL_CMP} = url`,
      ),
      canonicalNonSelf: countWhere(
        `${html} AND canonical IS NOT NULL AND canonical != ''
         AND ${CANONICAL_CMP} != url`,
      ),
      canonicalMismatch: countWhere(
        `${html}
         AND canonical IS NOT NULL AND canonical != ''
         AND canonical_http IS NOT NULL AND canonical_http != ''
         AND ${CANONICAL_CMP} != canonical_http`,
      ),
      canonicalConflicting: countWhere(
        `${html} AND canonical_distinct_count > 1`,
      ),
      canonicalCrossDomain: countWhere(
        `${html} AND canonical_cross_domain = 1`,
      ),
      noindexCanonicalConflict: countWhere(
        `${html} AND canonical IS NOT NULL AND canonical != ''
         AND ${CANONICAL_CMP} != url
         AND (meta_robots LIKE '%noindex%' OR meta_robots LIKE '%none%' OR x_robots_tag LIKE '%noindex%' OR x_robots_tag LIKE '%none%')`,
      ),
      redirectToNoindex: countWhere(
        `${html} AND status_code >= 300 AND status_code < 400
         AND redirect_final_url IS NOT NULL AND redirect_final_url != ''
         AND EXISTS (
           SELECT 1 FROM urls t WHERE t.url = urls.redirect_final_url
             AND t.indexability = 'non-indexable:noindex'
         )`,
      ),
      canonicalToNon200: countWhere(
        `${html} AND canonical IS NOT NULL AND canonical != ''
         AND EXISTS (
           SELECT 1 FROM urls t WHERE t.url = ${CANONICAL_CMP_Q}
             AND t.status_code IS NOT NULL
             AND (t.status_code < 200 OR t.status_code >= 400)
         )`,
      ),
      canonicalToRedirect: countWhere(
        `${html} AND canonical IS NOT NULL AND canonical != ''
         AND EXISTS (
           SELECT 1 FROM urls t WHERE t.url = ${CANONICAL_CMP_Q}
             AND t.status_code >= 300 AND t.status_code < 400
         )`,
      ),
      canonicalToNoindex: countWhere(
        `${html} AND canonical IS NOT NULL AND canonical != ''
         AND ${CANONICAL_CMP} != url
         AND EXISTS (
           SELECT 1 FROM urls t WHERE t.url = ${CANONICAL_CMP_Q}
             AND t.indexability = 'non-indexable:noindex'
         )`,
      ),
      contentThin: countWhere(
        `${indexable} AND indexability = 'indexable' AND word_count IS NOT NULL AND word_count < 300`,
      ),
      // Only a completed check yields a finding count — an unsupported or
      // language-mismatched page stores zero because nothing was collected.
      // Stating `status = 'ok'` keeps that explicit rather than leaning on
      // the count happening to be zero.
      spellingGrammar: countWhere(
        `${html} AND EXISTS (
           SELECT 1 FROM spelling_results s
            WHERE s.url = urls.url AND s.status = 'ok' AND s.match_count > 0
         )`,
      ),
      responseSlow: countWhere(`${html} AND response_time_ms > 1000`),
      responseVerySlow: countWhere(`${html} AND response_time_ms > 3000`),
      pageLarge: countWhere(`${html} AND content_length > 1048576`),
      urlTooLong: countWhere(`${html} AND LENGTH(url) > 2048`),
      urlUppercase: countWhere(`${html} AND ${URL_HAS_UPPERCASE}`),
      urlUnderscore: countWhere(`${html} AND INSTR(url, '_') > 0`),
      urlMultipleSlashes: countWhere(
        `${html} AND INSTR(SUBSTR(url, INSTR(url, '://') + 3), '//') > 0`,
      ),
      urlNonAscii: countWhere(`${html} AND ${URL_HAS_NON_ASCII}`),
      langMissing: countWhere(`${indexable} AND (lang IS NULL OR lang = '')`),
      viewportMissing: countWhere(`${indexable} AND (viewport IS NULL OR viewport = '')`),
      mobileParityMismatch: countWhere(`${html} AND mobile_parity_diff > 0`),
      contentWiderThanScreen: countWhere(
        `${html} AND mobile_usable >= 0 AND mobile_overflow_px > 4`,
      ),
      ogMissing: countWhere(
        `${indexable}
         AND (og_title IS NULL OR og_title = '')
         AND (og_description IS NULL OR og_description = '')
         AND (og_image IS NULL OR og_image = '')`,
      ),
      twitterMissing: countWhere(
        `${indexable}
         AND (twitter_card IS NULL OR twitter_card = '')
         AND (twitter_image IS NULL OR twitter_image = '')`,
      ),
      hstsMissing: countWhere(
        `${indexable} AND url LIKE 'https://%' AND (hsts IS NULL OR hsts = '')`,
      ),
      xFrameOptionsMissing: countWhere(
        `${indexable} AND (x_frame_options IS NULL OR x_frame_options = '')`,
      ),
      xContentTypeOptionsMissing: countWhere(
        `${indexable} AND (x_content_type_options IS NULL OR x_content_type_options = '')`,
      ),
      cspMissing: countWhere(`${indexable} AND (csp IS NULL OR csp = '')`),
      structuredDataMissing: countWhere(
        `${indexable} AND schema_block_count = 0 AND schema_invalid_count = 0
         AND microdata_count = 0 AND rdfa_count = 0`,
      ),
      structuredDataInvalid: countWhere(`${html} AND schema_invalid_count > 0`),
      paginationBroken: countWhere(
        `${html}
         AND (
           (pagination_next IS NOT NULL AND EXISTS (
             SELECT 1 FROM urls t WHERE t.url = urls.pagination_next
               AND t.status_code >= 400 AND t.status_code < 600))
           OR (pagination_prev IS NOT NULL AND EXISTS (
             SELECT 1 FROM urls t WHERE t.url = urls.pagination_prev
               AND t.status_code >= 400 AND t.status_code < 600))
         )`,
      ),
      hreflangXDefaultMissing: countWhere(
        `${html} AND hreflang_count > 0
         AND (hreflangs IS NULL OR INSTR(hreflangs, '"x-default"') = 0)`,
      ),
      mixedContent: countWhere(
        `${html} AND url LIKE 'https://%' AND mixed_content_count > 0`,
      ),
      mixedContentActive: countWhere(
        `${html} AND url LIKE 'https://%' AND mixed_content_active > 0`,
      ),
      mixedContentPassive: countWhere(
        `${html} AND url LIKE 'https://%' AND mixed_content_passive > 0`,
      ),
      faviconMissing: countWhere(`${indexable} AND (favicon IS NULL OR favicon = '')`),
      redirectLoop: countWhere(`${html} AND redirect_loop = 1`),
      redirectCanonicalChain: countWhere(
        'is_external = 0 AND status_code >= 300 AND status_code < 400 AND canonical_chain_length > 0',
      ),
      redirectChainLong: countWhere(`${html} AND redirect_chain_length > 3`),
      redirectSelf: countWhere(
        `${html} AND redirect_target IS NOT NULL AND redirect_target = url`,
      ),
      urlManyParams: countWhere(`${html} AND query_param_count > 5`),
      compressionMissing: countWhere(
        `${html} AND status_code >= 200 AND status_code < 300
         AND (content_encoding IS NULL OR content_encoding = '')`,
      ),
      nonIndexableInSitemap: countWhere(
        `is_external = 0 AND indexability LIKE 'non-indexable%'
         AND EXISTS (SELECT 1 FROM sitemap_urls s WHERE s.url = urls.url)`,
      ),
      non200InSitemap: countWhere(
        `is_external = 0
         AND status_code IS NOT NULL
         AND (status_code < 200 OR status_code >= 300)
         AND EXISTS (SELECT 1 FROM sitemap_urls s WHERE s.url = urls.url)`,
      ),
      imageMissingAlt: this.scalarCount(
        // Per-usage to match the per-usage Images tab (count = table). Legacy
        // projects with no usage rows fall back to the distinct-image count.
        `SELECT (CASE WHEN EXISTS(SELECT 1 FROM image_usages)
           THEN (SELECT COUNT(*) FROM image_usages WHERE alt IS NULL AND is_variant = 0)
           ELSE (SELECT COUNT(*) FROM images WHERE alt IS NULL AND occurrences > 0) END) AS c`,
      ),
      // Usages whose non-empty alt is shared with a different image —
      // non-descriptive / templated alt reuse. Per-usage, with the very
      // predicate the Images tab filters by, so the sidebar count equals
      // the rows the click lists (as Missing / Empty Alt already do).
      // Legacy projects without usage rows fall back to distinct images.
      imageDuplicateAlt: this.scalarCount(
        `SELECT (CASE WHEN EXISTS(SELECT 1 FROM image_usages)
           THEN (SELECT COUNT(*) FROM image_usages iu WHERE ${USAGE_DUPLICATE_ALT_PREDICATE})
           ELSE (SELECT COUNT(*) FROM images WHERE ${DUPLICATE_ALT_PREDICATE}) END) AS c`,
      ),
      metaRefreshUsed: countWhere(
        `${html} AND meta_refresh IS NOT NULL AND meta_refresh != ''`,
      ),
      charsetMismatch: countWhere(
        `${html} AND http_charset IS NOT NULL AND meta_charset IS NOT NULL
         AND http_charset != meta_charset`,
      ),
      canonicalOutsideHead: countWhere(`${html} AND canonical_outside_head > 0`),
      hreflangOutsideHead: countWhere(`${html} AND hreflang_outside_head > 0`),
      langContentMismatch: countWhere(`${html} AND lang_mismatch = 1`),
      soft404: countWhere(`${html} AND status_code BETWEEN 200 AND 299 AND soft_404 > 0`),
      redirectChain: countWhere(
        `is_external = 0 AND redirect_chain_length >= 2
         AND url NOT IN (SELECT p.redirect_target FROM urls p WHERE p.redirect_target IS NOT NULL)`,
      ),
      blockedByRobots: countWhere(
        `is_external = 0 AND indexability = 'non-indexable:robots-blocked' AND inlinks > 0`,
      ),
      noindexJsInjected: countWhere(`${html} AND js_noindex > 0`),
      titleChangedByJs: countWhere(`${html} AND js_title_changed > 0`),
      charsetMissing: countWhere(
        `${html} AND status_code >= 200 AND status_code < 300
         AND (charset IS NULL OR charset = '')`,
      ),
      ampValidationErrors: countWhere(
        `${html} AND amp_page = 1
         AND amp_validation_errors IS NOT NULL
         AND amp_validation_errors != ''
         AND amp_validation_errors != '[]'`,
      ),
      canonicalConflictNearDuplicate: countWhere(
        `${html} AND cluster_id > 0 AND cluster_size > 1
         AND canonical IS NOT NULL AND canonical != ''
         AND EXISTS (
           SELECT 1 FROM urls u2
           WHERE u2.cluster_id = urls.cluster_id AND u2.cluster_id > 0
             AND u2.is_external = 0 AND u2.content_kind = 'html'
             AND u2.canonical IS NOT NULL AND u2.canonical != ''
             AND COALESCE(NULLIF(u2.canonical_resolved, ''), u2.canonical)
                 != ${CANONICAL_CMP_Q}
             AND u2.url != urls.url
         )`,
      ),
      highBoilerplate: countWhere(
        `${html} AND boilerplate_coverage IS NOT NULL AND boilerplate_coverage > 50`,
      ),
      brokenLinksInternal: this.countBrokenLinks('internal'),
      brokenLinksExternal: this.countBrokenLinks('external'),
      nearDuplicate: countWhere(`${html} AND cluster_id > 0 AND cluster_size > 1`),
      duplicateContentExact: dup('content_hash'),
      hreflangInvalidCode: countWhere(`${html} AND hreflang_invalid_count > 0`),
      hreflangSelfRefMissing: countWhere(
        `${html} AND hreflang_count > 0 AND hreflang_self_ref_missing = 1`,
      ),
      hreflangSelfOnly: countWhere(`${html} AND hreflang_self_only = 1`),
      hreflangLangMismatch: countWhere(`${html} AND hreflang_lang_mismatch = 1`),
      hreflangReciprocityMissing: countWhere(
        `${html} AND hreflang_reciprocity_missing > 0`,
      ),
      hreflangTargetIssues: countWhere(`${html} AND hreflang_target_issues > 0`),
      hreflangUnlinked: countWhere(`${html} AND hreflang_unlinked > 0`),
      // null = inlinks never computed (crawl stopped early, old project).
      orphanPage:
        this.getMeta(INLINKS_COMPUTED_META_KEY) === null
          ? null
          : countWhere(ORPHAN_PAGE_SQL),
      crawledNotInSitemap: countWhere(
        `${html} AND status_code >= 200 AND status_code < 300
         AND indexability = 'indexable'
         AND NOT EXISTS (SELECT 1 FROM sitemap_urls s WHERE s.url = urls.url)`,
      ),
      redirectInSitemap: countWhere(
        `is_external = 0 AND status_code >= 300 AND status_code < 400
         AND EXISTS (SELECT 1 FROM sitemap_urls s WHERE s.url = urls.url)`,
      ),
      sitemapNotCrawled: this.scalarCount(
        `SELECT COUNT(*) AS c FROM sitemap_urls s
          WHERE NOT EXISTS (SELECT 1 FROM urls u WHERE u.url = s.url)`,
      ),
      h1Empty: countWhere(`${html} AND h1_count > 0 AND (h1 IS NULL OR h1 = '')`),
      h1TooLong: countWhere(`${html} AND h1_length > 70`),
      titleMultiple: countWhere(`${html} AND title_count > 1`),
      urlFragment: countWhere(`${html} AND INSTR(url, '#') > 0`),
      urlSpaces: countWhere(
        `${html} AND (INSTR(url, ' ') > 0 OR INSTR(url, '%20') > 0)`,
      ),
      urlMalformed: countWhere(`${html} AND url_malformed = 1`),
      crawlTrap: countWhere(`${html} AND url_trap IS NOT NULL AND url_trap != ''`),
      // Image-level (was page-level `images_empty_alt > 0`): count distinct
      // images with an explicit `alt=""` so it's the same unit as Missing
      // Alt and matches the Images tab drill-down.
      imageEmptyAlt: this.scalarCount(
        `SELECT (CASE WHEN EXISTS(SELECT 1 FROM image_usages)
           THEN (SELECT COUNT(*) FROM image_usages WHERE alt = '' AND is_variant = 0)
           ELSE (SELECT COUNT(*) FROM images WHERE alt = '') END) AS c`,
      ),
      linkEmptyAnchor: countWhere(`${html} AND empty_anchor_count > 0`),
      linkEmptyHref: countWhere(`${html} AND empty_href_count > 0`),
      // Per usage, like Missing Alt. `has_title` is NULL on rows written
      // before it was recorded, so an old crawl counts 0, not everything.
      imageMissingTitle: this.scalarCount(
        'SELECT COUNT(*) AS c FROM image_usages WHERE has_title = 0 AND is_variant = 0',
      ),
      appleTouchIconMissing: countWhere(
        `${html} AND status_code >= 200 AND status_code < 300
         AND (apple_touch_icon IS NULL OR apple_touch_icon = '')`,
      ),
      manifestMissing: countWhere(
        `${html} AND status_code >= 200 AND status_code < 300
         AND (manifest_url IS NULL OR manifest_url = '')`,
      ),
      feedMissing: countWhere(
        `${html} AND status_code >= 200 AND status_code < 300
         AND (feed_url IS NULL OR feed_url = '')`,
      ),
      titlePixelWidthTooLong: countWhere(`${html} AND title_pixel_width > 600`),
      metaPixelWidthTooLong: countWhere(`${html} AND meta_pixel_width > 990`),
      insecureFormAction: countWhere(
        `${html} AND url LIKE 'https://%' AND insecure_form_action_count > 0`,
      ),
      missingSri: countWhere(`${html} AND missing_sri_count > 0`),
      ttfbSlow: countWhere(`${html} AND ttfb_ms IS NOT NULL AND ttfb_ms > 600`),
      ttfbVerySlow: countWhere(
        `${html} AND ttfb_ms IS NOT NULL AND ttfb_ms > 1800`,
      ),
      cookieNoSecure: countWhere(
        `${html} AND cookies_insecure > 0 AND url LIKE 'https://%'`,
      ),
      cookieNoHttpOnly: countWhere(`${html} AND cookies_no_httponly > 0`),
      cookieNoSameSite: countWhere(`${html} AND cookies_no_samesite > 0`),
      queryStringTooLong: countWhere(`${html} AND query_string_length > 100`),
      folderDepthTooDeep: countWhere(`${html} AND folder_depth > 4`),
      http2NotSupported: countWhere(
        `${html} AND http_protocol = 'http/1.1'`,
      ),
      http3NotSupported: countWhere(
        `${html} AND http_protocol IS NOT NULL AND http_protocol != 'h3'`,
      ),
      renderBlocking: countWhere(`${html} AND render_blocking_count > 5`),
      keepaliveDisabled: countWhere(`${html} AND keep_alive = 0`),
      titlePlaceholder: countWhere(
        `${html} AND title IS NOT NULL AND title != ''
         AND (
           LOWER(title) IN ('untitled', 'untitled document', 'default title',
                             'new page', 'page', 'home', 'index', 'document',
                             'welcome', 'untitled-1', 'untitled 1', 'home page')
           OR LOWER(title) GLOB 'page [0-9]*'
           OR LOWER(title) LIKE 'untitled%'
         )`,
      ),
      analyticsMissing: countWhere(
        `${html} AND status_code BETWEEN 200 AND 299
         AND indexability = 'indexable'
         AND (analytics_trackers IS NULL OR analytics_trackers = '[]' OR analytics_trackers = '')`,
      ),
      analyticsMultipleGa4: countWhere(
        `${html} AND analytics_trackers IS NOT NULL
         AND (
           LENGTH(analytics_trackers) - LENGTH(REPLACE(analytics_trackers, '"name":"Google Analytics 4"', ''))
         ) / LENGTH('"name":"Google Analytics 4"') > 1`,
      ),
      analyticsUaLegacy: countWhere(
        `${html} AND analytics_trackers IS NOT NULL
         AND analytics_trackers LIKE '%"name":"Google Analytics (UA)"%'`,
      ),
      analyticsPixelWithoutPolicy: countWhere(
        `${html} AND analytics_trackers IS NOT NULL
         AND (analytics_trackers LIKE '%"Facebook Pixel"%'
           OR analytics_trackers LIKE '%"TikTok Pixel"%'
           OR analytics_trackers LIKE '%"Pinterest Tag"%'
           OR analytics_trackers LIKE '%"LinkedIn Insight Tag"%')
         AND (permissions_policy IS NULL OR permissions_policy = '')`,
      ),
      imageTooLarge: issueCount('issues:image-too-large'),
      sslCertExpired: countWhere(
        `${html} AND url LIKE 'https://%'
         AND EXISTS (
           SELECT 1 FROM host_certs hc
            WHERE hc.host = LOWER(SUBSTR(urls.url, 9, INSTR(SUBSTR(urls.url, 9), '/') - 1))
              AND hc.days_until_expiry IS NOT NULL
              AND hc.days_until_expiry < 0
         )`,
      ),
      sslCertExpiringSoon: countWhere(
        `${html} AND url LIKE 'https://%'
         AND EXISTS (
           SELECT 1 FROM host_certs hc
            WHERE hc.host = LOWER(SUBSTR(urls.url, 9, INSTR(SUBSTR(urls.url, 9), '/') - 1))
              AND hc.days_until_expiry IS NOT NULL
              AND hc.days_until_expiry >= 0
              AND hc.days_until_expiry <= 30
         )`,
      ),
      sslProtocolOld: countWhere(
        `${html} AND url LIKE 'https://%'
         AND EXISTS (
           SELECT 1 FROM host_certs hc
            WHERE hc.host = LOWER(SUBSTR(urls.url, 9, INSTR(SUBSTR(urls.url, 9), '/') - 1))
              AND ${SSL_PROTOCOL_OLD_PREDICATE}
         )`,
      ),
      sslSignatureWeak: countWhere(
        `${html} AND url LIKE 'https://%'
         AND EXISTS (
           SELECT 1 FROM host_certs hc
            WHERE hc.host = LOWER(SUBSTR(urls.url, 9, INSTR(SUBSTR(urls.url, 9), '/') - 1))
              AND hc.signature_algorithm IS NOT NULL
              AND (
                LOWER(hc.signature_algorithm) LIKE '%sha1%'
                OR LOWER(hc.signature_algorithm) LIKE '%md5%'
              )
         )`,
      ),
      hstsNoPreload: countWhere(
        `${html} AND url LIKE 'https://%'
         AND hsts IS NOT NULL AND hsts != ''
         AND LOWER(hsts) NOT LIKE '%preload%'`,
      ),
      hstsMaxAgeShort: countWhere(
        `${html} AND url LIKE 'https://%'
         AND hsts IS NOT NULL AND hsts != ''
         AND CAST(
           TRIM(
             SUBSTR(
               LOWER(hsts),
               INSTR(LOWER(hsts), 'max-age=') + 8,
               CASE
                 WHEN INSTR(SUBSTR(LOWER(hsts), INSTR(LOWER(hsts), 'max-age=') + 8), ';') > 0
                   THEN INSTR(SUBSTR(LOWER(hsts), INSTR(LOWER(hsts), 'max-age=') + 8), ';') - 1
                 ELSE LENGTH(hsts)
               END
             )
           ) AS INTEGER
         ) < 31536000`,
      ),
      hstsNoIncludeSubdomains: countWhere(
        `${html} AND url LIKE 'https://%'
         AND hsts IS NOT NULL AND hsts != ''
         AND LOWER(hsts) NOT LIKE '%includesubdomains%'`,
      ),
      // Link- and image-correlated counters. Each of these used to run a
      // per-page EXISTS over `links` / `image_usages` inside the sidebar's
      // combined scan — O(pages × outlinks) on every tick, which on a 62k-
      // page crawl held a reader worker for minutes and starved the URL
      // table. They are materialised into `urls_issues` (see
      // EXPENSIVE_ISSUE_DEFINITIONS) and read back as one GROUP BY.
      anchorTextTooLong: issueCount('issues:anchor-text-too-long'),
      anchorTextGeneric: issueCount('issues:anchor-text-generic'),
      formInputUnlabeled: countWhere(
        `${html} AND form_input_unlabeled > 0`,
      ),
      imagesNoLazyLoading: countWhere(
        `${html} AND images_count >= 5 AND (images_lazy * 2) < images_count`,
      ),
      imagesNoResponsive: countWhere(
        `${html} AND images_count >= 5 AND (images_responsive * 2) < images_count`,
      ),
      landmarkMainMissing: countWhere(
        `${html} AND status_code >= 200 AND status_code < 300
         AND indexability = 'indexable' AND landmark_main = 0`,
      ),
      skipLinkMissing: countWhere(
        `${html} AND status_code >= 200 AND status_code < 300
         AND indexability = 'indexable' AND skip_link_present = 0`,
      ),
      ariaInvalidRole: countWhere(`${html} AND aria_invalid_roles > 0`),
      pageTooLargeCritical: countWhere(
        `${html} AND content_length > 3145728`,
      ),
      paginationCanonicalConflict: countWhere(
        `${html} AND ((pagination_next IS NOT NULL AND pagination_next != '')
                  OR (pagination_prev IS NOT NULL AND pagination_prev != ''))
         AND canonical IS NOT NULL AND canonical != ''
         AND ${CANONICAL_CMP} != url`,
      ),
      schemaDuplicateId: countWhere(`${html} AND schema_duplicate_ids > 0`),
      schemaUnknownType: countWhere(`${html} AND schema_unknown_types > 0`),
      schemaMissingRequired: countWhere(
        `${html} AND schema_missing_required > 0`,
      ),
      schemaMissingRecommended: countWhere(
        `${html} AND schema_missing_recommended > 0`,
      ),
      imageBrokenSrc: issueCount('issues:image-broken-src'),
      targetBlankNoNoopener: issueCount('issues:target-blank-no-noopener'),
      pageEmpty: countWhere(
        `${html} AND status_code BETWEEN 200 AND 299 AND indexability = 'indexable'
         AND word_count IS NOT NULL AND word_count < 30`,
      ),
      ogImageNotAbsolute: countWhere(
        `${html} AND og_image IS NOT NULL AND og_image != ''
         AND og_image NOT LIKE 'http://%' AND og_image NOT LIKE 'https://%'`,
      ),
      twitterImageNotAbsolute: countWhere(
        `${html} AND twitter_image IS NOT NULL AND twitter_image != ''
         AND twitter_image NOT LIKE 'http://%' AND twitter_image NOT LIKE 'https://%'`,
      ),
      canonicalNotAbsolute: countWhere(
        `${html} AND canonical IS NOT NULL AND canonical != ''
         AND canonical NOT LIKE 'http://%' AND canonical NOT LIKE 'https://%'`,
      ),
      descriptionEqualsTitle: countWhere(
        `${html} AND title IS NOT NULL AND title != ''
         AND meta_description IS NOT NULL AND meta_description != ''
         AND TRIM(LOWER(title)) = TRIM(LOWER(meta_description))`,
      ),
      titleSingleWord: countWhere(
        `${html} AND title IS NOT NULL AND title != ''
         AND TRIM(title) NOT LIKE '% %'`,
      ),
      externalLinksTooMany: issueCount('issues:external-links-too-many'),
      outlinksZero: countWhere(
        `${html} AND status_code BETWEEN 200 AND 299
         AND indexability = 'indexable'
         AND outlinks = 0`,
      ),
      internalLinkToRedirect: issueCount('issues:internal-link-to-redirect'),
      h1EqualsTitle: countWhere(
        `${html} AND title IS NOT NULL AND title != ''
         AND h1 IS NOT NULL AND h1 != ''
         AND TRIM(LOWER(title)) = TRIM(LOWER(h1))`,
      ),
      // The next three counters were O(n²) correlated subqueries that
      // dominated SQLite CPU when run on every sidebar tick. They are
      // now materialised post-crawl into `urls_issues` (see
      // `recomputeUrlsIssues` + EXPENSIVE_ISSUE_DEFINITIONS). Reads
      // here are O(1) Map.get; mid-crawl (before the first recompute)
      // they show 0 and refill at the next pass.
      deadExternalDomain: issueCount('issues:dead-external-domain'),
      duplicateUrlPostNorm: issueCount('issues:duplicate-url-post-norm'),
      canonicalChainMultiHop: issueCount('issues:canonical-chain-multi-hop'),
      imageSlowLoading: issueCount('issues:image-slow-loading'),
      descriptionEqualsH1: countWhere(
        `${html} AND meta_description IS NOT NULL AND meta_description != ''
         AND h1 IS NOT NULL AND h1 != ''
         AND TRIM(LOWER(meta_description)) = TRIM(LOWER(h1))`,
      ),
      jsOnlyNavigation: countWhere(`${html} AND js_only_links_count > 0`),
      textCodeRatioLow: countWhere(
        `${html} AND text_code_ratio IS NOT NULL AND text_code_ratio < 10`,
      ),
      fleschVeryDifficult: countWhere(
        `${html} AND flesch_reading_ease IS NOT NULL AND flesch_reading_ease < 30`,
      ),
      gunningFogVeryHigh: countWhere(
        `${html} AND gunning_fog_index IS NOT NULL AND gunning_fog_index > 17`,
      ),
      corsWildcardWithCredentials: countWhere(
        `${html} AND TRIM(cors_allow_origin) = '*' AND cors_allow_credentials = 1`,
      ),
      corsWildcardOrigin: countWhere(
        `${html} AND TRIM(cors_allow_origin) = '*' AND cors_allow_credentials != 1`,
      ),
      httpNotHttps: countWhere(
        `${html}
         AND url LIKE 'http://%'
         AND url NOT LIKE 'http://localhost%'
         AND url NOT LIKE 'http://127.0.0.1%'
         AND url NOT LIKE 'http://%.local/%'
         AND url NOT LIKE 'http://%.local'`,
      ),
      renderBlockingCritical: countWhere(`${html} AND render_blocking_count > 20`),
      ogImageTooLarge: issueCount('issues:og-image-too-large'),
      twitterImageTooLarge: issueCount('issues:twitter-image-too-large'),
      ogImageNot200: issueCount('issues:og-image-not-200'),
      twitterImageNot200: issueCount('issues:twitter-image-not-200'),
      // Counted through the same predicate the sidebar click applies.
      ogIncomplete: countWhere(categoryWhereClause('issues:og-incomplete') ?? '1 = 0'),
      twitterIncomplete: countWhere(categoryWhereClause('issues:twitter-incomplete') ?? '1 = 0'),
      ogImageWrongAspect: countWhere(
        `${html} AND og_image IS NOT NULL AND og_image != ''
         AND og_image_width > 0 AND og_image_height > 0
         AND (
           og_image_width < 200 OR og_image_height < 200
           OR (CAST(og_image_width AS REAL) / og_image_height) NOT BETWEEN 1.5 AND 2.3
         )`,
      ),
      twitterImageWrongAspect: countWhere(
        `${html} AND twitter_image IS NOT NULL AND twitter_image != ''
         AND twitter_image_width > 0 AND twitter_image_height > 0
         AND (
           (LOWER(COALESCE(twitter_card, '')) = 'summary_large_image' AND (
              twitter_image_width < 300 OR twitter_image_height < 157
              OR (CAST(twitter_image_width AS REAL) / twitter_image_height) NOT BETWEEN 1.7 AND 2.3))
           OR
           (LOWER(COALESCE(twitter_card, '')) != 'summary_large_image' AND (
              twitter_image_width < 144 OR twitter_image_height < 144
              OR (CAST(twitter_image_width AS REAL) / twitter_image_height) NOT BETWEEN 0.8 AND 1.25))
         )`,
      ),
      lowContrastText: countWhere(
        `${html} AND a11y_low_contrast IS NOT NULL AND a11y_low_contrast > 0`,
      ),
      focusOutlineSuppressed: countWhere(`${html} AND a11y_focus_suppressed = 1`),
      fontTooSmall: countWhere(
        `${html} AND a11y_small_font IS NOT NULL AND a11y_small_font > 0`,
      ),
      tapTargetsTooSmall: countWhere(
        `${html} AND a11y_tap_targets_small IS NOT NULL AND a11y_tap_targets_small > 0`,
      ),
      paginationSequenceBreak: countWhere(
        `${html} AND pagination_sequence_break = 1`,
      ),
      linksPerPageTooMany: countWhere(`${html} AND outlinks > 100`),
      hreflangInconsistentLang: countWhere(
        `${html} AND hreflang_inconsistent_lang = 1`,
      ),
      pageManyRequests: countWhere(
        `${html} AND subresource_request_count > 100`,
      ),
      overBudget: countWhere(
        `${html} AND budget_status IS NOT NULL AND budget_status > 0`,
      ),
    };
  }

  /**
   * Async wrapper around `getOverviewCounts` for the reader worker.
   *
   * The counters themselves are no longer the problem — folding ~150
   * per-clause scans into one combined scan (see `runOverviewBatch`) is
   * what made the aggregate affordable. The `setImmediate` here is only
   * so the worker drains any queued short query before committing its
   * thread to the scan; it is not a substitute for the batch and never
   * was one on its own.
   *
   * Result is identical to `getOverviewCounts()`.
   */
  async getOverviewCountsAsync(): Promise<OverviewCounts> {
    await new Promise<void>((resolve) => setImmediate(resolve));
    return this.getOverviewCounts();
  }

  private countBrokenLinks(kind: 'internal' | 'external' | 'all'): number {
    const scope =
      kind === 'internal'
        ? 'AND l.is_internal = 1'
        : kind === 'external'
          ? 'AND l.is_internal = 0'
          : '';
    // Broken targets first (idx_urls_status, a few hundred rows), then
    // their inbound links through idx_links_to. Joining from `links`
    // walked every stored link on each sidebar tick.
    return this.scalarCount(
      `SELECT COUNT(*) AS c FROM links l
         WHERE l.to_url IN (
           SELECT url FROM urls WHERE status_code >= 400 AND status_code < 600
           UNION
           SELECT url FROM urls WHERE indexability = 'non-indexable:no-response'
         ) ${scope}`,
    );
  }

  getSummary(): CrawlSummary {
    const total = this.countUrls();
    const byStatus: Record<string, number> = {};
    const byContentKind: Record<string, number> = {};
    const byIndexability: Record<string, number> = {};

    for (const row of this.db
      .prepare(
        `SELECT COALESCE(CAST(status_code AS TEXT), 'unknown') AS status, COUNT(*) AS c FROM urls GROUP BY status`,
      )
      .all() as unknown as { status: string; c: number }[]) {
      byStatus[row.status] = row.c;
    }

    for (const row of this.db
      .prepare('SELECT content_kind, COUNT(*) AS c FROM urls GROUP BY content_kind')
      .all() as unknown as { content_kind: ContentKind; c: number }[]) {
      byContentKind[row.content_kind] = row.c;
    }

    for (const row of this.db
      .prepare('SELECT indexability, COUNT(*) AS c FROM urls GROUP BY indexability')
      .all() as unknown as { indexability: string; c: number }[]) {
      byIndexability[row.indexability] = row.c;
    }

    const avg = this.db
      .prepare('SELECT AVG(response_time_ms) AS avg FROM urls WHERE response_time_ms IS NOT NULL')
      .get() as { avg: number | null };
    const bytes = this.db
      .prepare('SELECT COALESCE(SUM(content_length), 0) AS total FROM urls')
      .get() as { total: number };

    return {
      total,
      byStatus,
      byContentKind: byContentKind as CrawlSummary['byContentKind'],
      byIndexability,
      avgResponseTimeMs: Math.round(avg.avg ?? 0),
      totalBytes: bytes.total,
    };
  }

  getUrlById(id: number): CrawlUrlRow | null {
    const row = this.db.prepare('SELECT * FROM urls WHERE id = ?').get(id) as
      | UrlRowDb
      | undefined;
    return row ? this.rowFromDb(row) : null;
  }

  /** Resolve a URL string to its numeric id, or null if absent. Used by
   *  the MCP server when a caller supplies a URL instead of an id. */
  getUrlIdByUrl(url: string): number | null {
    const row = this.stmtGetUrlId.get(url) as { id: number } | undefined;
    return row ? row.id : null;
  }

  /**
   * {@link getUrlIdByUrl} for an address someone typed. Rows hold the
   * normalised form, so `https://x.com`, `https://x.com/ürün` and
   * `https://x.com/a#top` are looked up as `https://x.com/`,
   * `https://x.com/%C3%BCr%C3%BCn` and `https://x.com/a`.
   */
  findUrlId(url: string): number | null {
    const exact = this.getUrlIdByUrl(url);
    if (exact !== null) return exact;
    try {
      const parsed = new URL(url.trim());
      parsed.hash = '';
      return this.getUrlIdByUrl(parsed.href);
    } catch {
      return null;
    }
  }

  getInlinks(url: string, limit: number): { rows: InlinkRow[]; total: number } {
    // Hyperlinks come from `links`. An image's or a script / stylesheet /
    // font's inlinks are the pages that embed it, which live in
    // `image_usages` and `resource_usages` — the tab was empty for every
    // such row while this read `links` alone.
    const hyperTotal = (
      this.db
        .prepare('SELECT COUNT(*) AS c FROM links WHERE to_url = ? AND is_self = 0')
        .get(url) as { c: number }
    ).c;
    const imageTotal = (
      this.db
        .prepare(
          `SELECT COUNT(*) AS c FROM image_usages iu
             JOIN images i ON i.id = iu.image_id WHERE i.src = ?`,
        )
        .get(url) as { c: number }
    ).c;
    const resourceTotal = (
      this.db
        .prepare(
          `SELECT COUNT(*) AS c FROM resource_usages ru
             JOIN resources r ON r.id = ru.resource_id WHERE r.url = ?`,
        )
        .get(url) as { c: number }
    ).c;
    const total = hyperTotal + imageTotal + resourceTotal;
    type Row = {
      from_url: string;
      from_status_code: number | null;
      to_status_code: number | null;
      to_size: number | null;
      to_final_url: string | null;
      to_final_status_code: number | null;
      type: string | null;
      anchor: string | null;
      alt_text: string | null;
      rel: string | null;
      target: string | null;
      path_type: string | null;
      link_path: string | null;
      link_position: string | null;
      link_origin: string | null;
    };
    const rows = this.db
      .prepare(
        `SELECT
           f.url AS from_url,
           f.status_code AS from_status_code,
           t.status_code AS to_status_code,
           t.content_length AS to_size,
           t.redirect_final_url AS to_final_url,
           ft.status_code AS to_final_status_code,
           l.type, l.anchor, l.alt_text, l.rel, l.target,
           l.path_type, l.link_path, l.link_position, l.link_origin
         FROM links l
         JOIN urls f ON l.from_url_id = f.id
         LEFT JOIN urls t ON l.to_url = t.url
         LEFT JOIN urls ft ON ft.url = t.redirect_final_url
         WHERE l.to_url = ? AND l.is_self = 0
         LIMIT ?`,
      )
      .all(url, limit) as unknown as Row[];
    if (rows.length < limit && imageTotal > 0) {
      rows.push(
        ...(this.db
          .prepare(
            `SELECT
               f.url AS from_url,
               f.status_code AS from_status_code,
               t.status_code AS to_status_code,
               t.content_length AS to_size,
           t.redirect_final_url AS to_final_url,
           ft.status_code AS to_final_status_code,
               'image' AS type, NULL AS anchor, iu.alt AS alt_text, NULL AS rel, NULL AS target,
               NULL AS path_type, NULL AS link_path, NULL AS link_position, 'html' AS link_origin
             FROM image_usages iu
             JOIN images i ON i.id = iu.image_id
             JOIN urls f ON f.id = iu.from_url_id
             LEFT JOIN urls t ON t.url = i.src
         LEFT JOIN urls ft ON ft.url = t.redirect_final_url
             WHERE i.src = ?
             LIMIT ?`,
          )
          .all(url, limit - rows.length) as unknown as Row[]),
      );
    }
    if (rows.length < limit && resourceTotal > 0) {
      rows.push(
        ...(this.db
          .prepare(
            `SELECT
               f.url AS from_url,
               f.status_code AS from_status_code,
               t.status_code AS to_status_code,
               t.content_length AS to_size,
           t.redirect_final_url AS to_final_url,
           ft.status_code AS to_final_status_code,
               CASE r.kind WHEN 'css' THEN 'stylesheet' WHEN 'js' THEN 'script'
                           WHEN 'image' THEN 'image' ELSE 'other' END AS type,
               NULL AS anchor, NULL AS alt_text, NULL AS rel, NULL AS target,
               NULL AS path_type, NULL AS link_path, NULL AS link_position, 'html' AS link_origin
             FROM resource_usages ru
             JOIN resources r ON r.id = ru.resource_id
             JOIN urls f ON f.id = ru.from_url_id
             LEFT JOIN urls t ON t.url = r.url
         LEFT JOIN urls ft ON ft.url = t.redirect_final_url
             WHERE r.url = ?
             LIMIT ?`,
          )
          .all(url, limit - rows.length) as unknown as Row[]),
      );
    }
    return {
      total,
      rows: rows.map((r) => ({
        fromUrl: r.from_url,
        fromStatusCode: r.from_status_code,
        toStatusCode: r.to_status_code,
        toSize: r.to_size,
        toFinalUrl: r.to_final_url,
        toFinalStatusCode: r.to_final_status_code,
        type: (r.type as InlinkRow['type']) ?? 'hyperlink',
        anchor: r.anchor,
        altText: r.alt_text,
        rel: r.rel,
        target: r.target,
        pathType: (r.path_type as InlinkRow['pathType']) ?? null,
        linkPath: r.link_path,
        linkPosition: (r.link_position as InlinkRow['linkPosition']) ?? null,
        linkOrigin: (r.link_origin as InlinkRow['linkOrigin']) ?? 'html',
      })),
    };
  }

  getOutlinks(urlId: number, limit: number): { rows: OutlinkRow[]; total: number } {
    const linkTotal = (
      this.db
        .prepare('SELECT COUNT(*) AS c FROM links WHERE from_url_id = ?')
        .get(urlId) as { c: number }
    ).c;
    const uncrawlableTotal = (
      this.db
        .prepare('SELECT COUNT(*) AS c FROM uncrawlable_links WHERE from_url_id = ?')
        .get(urlId) as { c: number }
    ).c;
    const total = linkTotal + uncrawlableTotal;
    const rows = this.db
      .prepare(
        `SELECT
           l.to_url,
           t.status_code AS to_status_code,
           t.content_length AS to_size,
           t.redirect_final_url AS to_final_url,
           ft.status_code AS to_final_status_code,
           l.type, l.anchor, l.alt_text, l.rel, l.target,
           l.path_type, l.link_path, l.link_position, l.link_origin,
           l.is_internal
         FROM links l
         LEFT JOIN urls t ON l.to_url = t.url
         LEFT JOIN urls ft ON ft.url = t.redirect_final_url
         WHERE l.from_url_id = ?
         LIMIT ?`,
      )
      .all(urlId, limit) as unknown as {
      to_url: string;
      to_status_code: number | null;
      to_size: number | null;
      to_final_url: string | null;
      to_final_status_code: number | null;
      type: string | null;
      anchor: string | null;
      alt_text: string | null;
      rel: string | null;
      target: string | null;
      path_type: string | null;
      link_path: string | null;
      link_position: string | null;
      link_origin: string | null;
      is_internal: number;
    }[];
    const out: OutlinkRow[] = rows.map((r) => ({
      toUrl: r.to_url,
      toStatusCode: r.to_status_code,
      toSize: r.to_size,
      toFinalUrl: r.to_final_url,
      toFinalStatusCode: r.to_final_status_code,
      type: (r.type as OutlinkRow['type']) ?? 'hyperlink',
      anchor: r.anchor,
      altText: r.alt_text,
      rel: r.rel,
      target: r.target,
      pathType: (r.path_type as OutlinkRow['pathType']) ?? null,
      linkPath: r.link_path,
      linkPosition: (r.link_position as OutlinkRow['linkPosition']) ?? null,
      linkOrigin: (r.link_origin as OutlinkRow['linkOrigin']) ?? 'html',
      isInternal: r.is_internal === 1,
      crawlability: 'crawlable',
    }));
    // Uncrawlable links follow the regular ones, inside the same limit.
    // `toUrl` falls back to the code when no address could be read, so the
    // row still says what the link is.
    const room = limit - out.length;
    if (uncrawlableTotal > 0 && room > 0) {
      const extra = this.db
        .prepare(
          `SELECT u.to_url, u.code, u.kind, u.anchor, u.link_path, u.link_position,
                  u.is_internal,
                  t.status_code AS to_status_code,
                  t.content_length AS to_size,
                  t.redirect_final_url AS to_final_url,
                  ft.status_code AS to_final_status_code
             FROM uncrawlable_links u
             LEFT JOIN urls t ON t.url = u.to_url
             LEFT JOIN urls ft ON ft.url = t.redirect_final_url
            WHERE u.from_url_id = ?
            ORDER BY u.id
            LIMIT ?`,
        )
        .all(urlId, room) as unknown as {
        to_url: string | null;
        code: string;
        kind: string;
        anchor: string | null;
        link_path: string | null;
        link_position: string | null;
        is_internal: number;
        to_status_code: number | null;
        to_size: number | null;
        to_final_url: string | null;
        to_final_status_code: number | null;
      }[];
      for (const r of extra) {
        out.push({
          toUrl: r.to_url ?? r.code,
          toStatusCode: r.to_status_code,
          toSize: r.to_size,
          toFinalUrl: r.to_final_url,
          toFinalStatusCode: r.to_final_status_code,
          type: 'hyperlink',
          anchor: r.anchor,
          altText: null,
          rel: null,
          target: null,
          pathType: null,
          linkPath: r.link_path,
          linkPosition: (r.link_position as OutlinkRow['linkPosition']) ?? null,
          linkOrigin: 'html',
          isInternal: r.is_internal === 1,
          crawlability: 'uncrawlable',
          uncrawlableKind: r.kind as UncrawlableLinkKind,
        });
      }
    }
    return { total, rows: out };
  }

  getUrlDetail(id: number, linkLimit = 500): UrlDetail | null {
    const row = this.getUrlById(id);
    if (!row) return null;
    const inl = this.getInlinks(row.url, linkLimit);
    const outl = this.getOutlinks(id, linkLimit);
    const headers = this.getUrlHeaders(id);
    return {
      row,
      inlinks: inl.rows,
      inlinksTotal: inl.total,
      outlinks: outl.rows,
      outlinksTotal: outl.total,
      headers,
    };
  }

  /**
   * Replace any previously-stored response headers for this URL with the
   * given set. Old rows are deleted first so a re-crawl doesn't accumulate
   * stale entries when servers change their header set.
   *
   * Header names are stored lowercased (HTTP header names are
   * case-insensitive), values are kept as the server sent them. Values
   * over 4 KB are truncated with a marker so the row size stays bounded
   * on adversarial servers.
   */
  setUrlHeaders(urlId: number, entries: Iterable<readonly [string, string]>): void {
    const list: { name: string; value: string }[] = [];
    const seen = new Set<string>();
    for (const [rawName, rawValue] of entries) {
      const name = rawName.trim().toLowerCase();
      if (!name) continue;
      if (seen.has(name)) continue;
      seen.add(name);
      let value = rawValue ?? '';
      // Never persist the VALUE of secret headers. A logged-in crawl's
      // `set-cookie` (session tokens) or an `authorization` echo would
      // otherwise land in the .seoproject (a file users email around), the
      // URL Details panel, and any connected MCP agent's reach. The header's
      // presence is still recorded (name kept); `analyseCookies` derives the
      // Secure/HttpOnly/SameSite flags the UI needs from its own pass.
      if (name === 'set-cookie' || name === 'authorization' || name === 'proxy-authorization') {
        value = '[redacted]';
      }
      if (value.length > 4096) value = value.slice(0, 4093) + '...';
      list.push({ name, value });
    }
    // Skip the inner BEGIN when we're nested inside a `runInTransaction`
    // — the outer call already opened a transaction and SQLite forbids
    // nested BEGIN. The outer COMMIT/ROLLBACK covers our work too.
    const ownsTx = !this.isInTransaction();
    if (ownsTx) this.db.exec('BEGIN');
    try {
      this.db.prepare('DELETE FROM headers WHERE url_id = ?').run(urlId);
      if (list.length > 0) {
        const placeholders = list.map(() => '(?, ?, ?)').join(',');
        const args: (number | string)[] = [];
        for (const h of list) args.push(urlId, h.name, h.value);
        this.db
          .prepare(`INSERT INTO headers (url_id, name, value) VALUES ${placeholders}`)
          .run(...args);
      }
      if (ownsTx) this.db.exec('COMMIT');
    } catch (err) {
      if (ownsTx) {
        try {
          this.db.exec('ROLLBACK');
        } catch {
          /* ignore */
        }
      }
      throw err;
    }
  }

  getUrlHeaders(urlId: number): { name: string; value: string }[] {
    return this.db
      .prepare('SELECT name, value FROM headers WHERE url_id = ? ORDER BY name')
      .all(urlId) as { name: string; value: string }[];
  }

  /**
   * Persist (or overwrite) the raw HTML body snapshot for a URL — drives
   * the View Source detail tab. Body length is capped at `cap` bytes
   * (default 1 MB) so a single adversarial page can't bloat the project
   * file. The full pre-truncation length is stored alongside the snippet
   * so the UI can warn the user when a body was clipped.
   */
  setUrlSource(urlId: number, body: string, cap = 1_048_576): void {
    const fullLength = Buffer.byteLength(body, 'utf8');
    let stored = body;
    let truncated = 0;
    if (fullLength > cap) {
      stored = truncateUtf8(body, cap);
      truncated = 1;
    }
    this.db
      .prepare(
        `INSERT INTO url_sources (url_id, body, body_length, truncated)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(url_id) DO UPDATE SET
           body = excluded.body,
           body_length = excluded.body_length,
           truncated = excluded.truncated,
           captured_at = CURRENT_TIMESTAMP`,
      )
      .run(urlId, this.bodies.pack(stored), fullLength, truncated);
  }

  /**
   * Read back the raw HTML body for a URL. Returns null when no snapshot
   * was stored — typically because the page is non-HTML, the crawl
   * predates this feature, or storeBodySnapshots was disabled in config.
   */
  /**
   * The numbers `diagnoseCrawl` reads: status mix, failures, blocks,
   * thin / JS-only pages, traps, depth. One aggregate pass over `urls`
   * plus two small lookups — cheap enough for an agent to call often.
   */
  crawlHealthStats(startUrl?: string | null): {
    internalUrls: number;
    answered: number;
    htmlOk: number;
    status429: number;
    status503: number;
    status5xx: number;
    status403: number;
    noResponse: number;
    timeouts: number;
    botBlocked: number;
    robotsBlocked: number;
    thinHtml: number;
    jsOnlyNav: number;
    traps: number;
    withQuery: number;
    maxDepthReached: number;
    atMaxDepth: number;
    start: { status: number | null; redirectTarget: string | null } | null;
    topErrors: { text: string; count: number }[];
  } {
    const r = this.db
      .prepare(
        `SELECT
           COUNT(*) AS internal_urls,
           SUM(status_code IS NOT NULL) AS answered,
           SUM(content_kind = 'html' AND status_code BETWEEN 200 AND 299) AS html_ok,
           SUM(status_code = 429) AS s429,
           SUM(status_code = 503) AS s503,
           SUM(status_code >= 500 AND status_code != 503) AS s5xx,
           SUM(status_code = 403) AS s403,
           SUM(indexability = 'non-indexable:no-response') AS no_response,
           SUM(indexability = 'non-indexable:no-response'
               AND (LOWER(status_text) LIKE '%timeout%' OR LOWER(status_text) LIKE '%timed out%')) AS timeouts,
           SUM(indexability = 'unknown:bot-blocked') AS bot_blocked,
           SUM(indexability = 'non-indexable:robots-blocked') AS robots_blocked,
           SUM(content_kind = 'html' AND status_code BETWEEN 200 AND 299
               AND word_count IS NOT NULL AND word_count < 50) AS thin_html,
           SUM(content_kind = 'html' AND js_only_links_count > 0) AS js_only_nav,
           SUM(url_trap IS NOT NULL AND url_trap != '') AS traps,
           SUM(INSTR(url, '?') > 0) AS with_query,
           MAX(depth) AS max_depth
         FROM urls WHERE is_external = 0`,
      )
      .get() as Record<string, number | null>;
    const n = (k: string): number => Number(r[k] ?? 0);
    const maxDepth = n('max_depth');
    const atMaxDepth = (
      this.db
        .prepare('SELECT COUNT(*) AS c FROM urls WHERE is_external = 0 AND depth = ?')
        .get(maxDepth) as { c: number }
    ).c;
    const topErrors = (
      this.db
        .prepare(
          `SELECT status_text AS text, COUNT(*) AS count FROM urls
            WHERE is_external = 0 AND indexability = 'non-indexable:no-response'
              AND status_text IS NOT NULL AND status_text != ''
            GROUP BY status_text ORDER BY count DESC LIMIT 5`,
        )
        .all() as { text: string; count: number }[]
    ).map((e) => ({ text: e.text.slice(0, 160), count: e.count }));
    let start: { status: number | null; redirectTarget: string | null } | null = null;
    if (startUrl) {
      const row = this.db
        .prepare('SELECT status_code, redirect_target FROM urls WHERE url = ?')
        .get(startUrl) as { status_code: number | null; redirect_target: string | null } | undefined;
      if (row) start = { status: row.status_code, redirectTarget: row.redirect_target };
    }
    return {
      internalUrls: n('internal_urls'),
      answered: n('answered'),
      htmlOk: n('html_ok'),
      status429: n('s429'),
      status503: n('s503'),
      status5xx: n('s5xx'),
      status403: n('s403'),
      noResponse: n('no_response'),
      timeouts: n('timeouts'),
      botBlocked: n('bot_blocked'),
      robotsBlocked: n('robots_blocked'),
      thinHtml: n('thin_html'),
      jsOnlyNav: n('js_only_nav'),
      traps: n('traps'),
      withQuery: n('with_query'),
      maxDepthReached: maxDepth,
      atMaxDepth,
      start,
      topErrors,
    };
  }

  /** Internal HTML pages that have a stored body (raw or rendered), for
   *  the "All Page Markdown" export. Ids and URLs only — bodies are read
   *  one at a time. */
  listPagesWithSource(): { id: number; url: string; title: string | null }[] {
    return this.db
      .prepare(
        `SELECT u.id, u.url, u.title FROM urls u
           JOIN url_sources s ON s.url_id = u.id
          WHERE u.is_external = 0 AND u.content_kind = 'html'
          ORDER BY u.id`,
      )
      .all() as unknown as { id: number; url: string; title: string | null }[];
  }

  getUrlSource(
    urlId: number,
  ): {
    body: string;
    bodyLength: number;
    truncated: boolean;
    capturedAt: string;
    renderedBody: string | null;
    renderedBodyLength: number | null;
    renderMs: number | null;
    screenshotFullpagePath: string | null;
    screenshotFoldPath: string | null;
    screenshotMobilePath: string | null;
  } | null {
    const row = this.db
      .prepare(
        `SELECT body, body_length, truncated, captured_at,
                rendered_body, rendered_body_length, render_ms,
                screenshot_fullpage_path, screenshot_fold_path, screenshot_mobile_path
           FROM url_sources WHERE url_id = ?`,
      )
      .get(urlId) as
      | {
          body: string | Uint8Array;
          body_length: number;
          truncated: number;
          captured_at: string;
          rendered_body: string | Uint8Array | null;
          rendered_body_length: number | null;
          render_ms: number | null;
          screenshot_fullpage_path: string | null;
          screenshot_fold_path: string | null;
          screenshot_mobile_path: string | null;
        }
      | undefined;
    if (!row) return null;
    return {
      body: this.bodies.unpack(row.body) ?? '',
      bodyLength: row.body_length,
      truncated: row.truncated === 1,
      capturedAt: row.captured_at,
      renderedBody: this.bodies.unpack(row.rendered_body),
      renderedBodyLength: row.rendered_body_length,
      renderMs: row.render_ms,
      screenshotFullpagePath: row.screenshot_fullpage_path,
      screenshotFoldPath: row.screenshot_fold_path,
      screenshotMobilePath: row.screenshot_mobile_path,
    };
  }

  /**
   * Persist the screenshot file paths for a URL. Screenshots live
   * on disk under `<projectDir>/screenshots/` — the DB only stores
   * the paths so the row size stays small. Pass `null` to clear an
   * individual field.
   */
  setUrlScreenshotPaths(
    urlId: number,
    paths: {
      fullpage?: string | null;
      fold?: string | null;
      mobile?: string | null;
    },
  ): void {
    this.db
      .prepare(
        `INSERT INTO url_sources (
            url_id, body, body_length, truncated,
            screenshot_fullpage_path, screenshot_fold_path, screenshot_mobile_path
          ) VALUES (?, '', 0, 0, ?, ?, ?)
         ON CONFLICT(url_id) DO UPDATE SET
           screenshot_fullpage_path =
             CASE WHEN excluded.screenshot_fullpage_path IS NULL
                  THEN url_sources.screenshot_fullpage_path
                  ELSE excluded.screenshot_fullpage_path END,
           screenshot_fold_path =
             CASE WHEN excluded.screenshot_fold_path IS NULL
                  THEN url_sources.screenshot_fold_path
                  ELSE excluded.screenshot_fold_path END,
           screenshot_mobile_path =
             CASE WHEN excluded.screenshot_mobile_path IS NULL
                  THEN url_sources.screenshot_mobile_path
                  ELSE excluded.screenshot_mobile_path END,
           captured_at = CURRENT_TIMESTAMP`,
      )
      .run(
        urlId,
        paths.fullpage ?? null,
        paths.fold ?? null,
        paths.mobile ?? null,
      );
  }

  /**
   * Re-point stored screenshot paths at a new sidecar directory. Save As
   * copies the sidecar next to the new document; without this rewrite the
   * rows keep naming the old location, and the saved copy's Screenshot tab
   * comes up blank. `REPLACE` leaves NULL columns NULL, so URLs with only
   * some variants captured are unaffected.
   */
  remapScreenshotDir(oldDir: string, newDir: string): number {
    if (!oldDir || !newDir || oldDir === newDir) return 0;
    const res = this.db
      .prepare(
        `UPDATE url_sources
            SET screenshot_fullpage_path = REPLACE(screenshot_fullpage_path, :old, :new),
                screenshot_fold_path     = REPLACE(screenshot_fold_path, :old, :new),
                screenshot_mobile_path   = REPLACE(screenshot_mobile_path, :old, :new)
          WHERE screenshot_fullpage_path IS NOT NULL
             OR screenshot_fold_path IS NOT NULL
             OR screenshot_mobile_path IS NOT NULL`,
      )
      .run({ old: oldDir, new: newDir });
    return Number(res.changes ?? 0);
  }

  /**
   * Persist the LCP candidate (largest above-fold element) details on
   * the urls row. All fields are nullable — only updated when present.
   */
  setUrlLcpCandidate(
    urlId: number,
    lcp: {
      selector: string;
      tagName: string;
      width: number;
      height: number;
      coverage: number;
      resourceUrl: string | null;
    } | null,
  ): void {
    if (!lcp) return;
    this.db
      .prepare(
        `UPDATE urls
           SET lcp_selector = ?,
               lcp_tag = ?,
               lcp_width = ?,
               lcp_height = ?,
               lcp_coverage = ?,
               lcp_resource_url = ?
         WHERE id = ?`,
      )
      .run(
        lcp.selector,
        lcp.tagName,
        lcp.width,
        lcp.height,
        lcp.coverage,
        lcp.resourceUrl,
        urlId,
      );
  }

  /** Persist mobile-usability audit verdict + raw overflow / viewport-meta flag. */
  setUrlMobileUsability(
    urlId: number,
    audit: {
      ok: boolean;
      overflowPx: number;
      hasViewportMeta: boolean;
    },
  ): void {
    this.db
      .prepare(
        `UPDATE urls
           SET mobile_usable = ?,
               mobile_overflow_px = ?,
               mobile_viewport_meta = ?
         WHERE id = ?`,
      )
      .run(
        audit.ok ? 1 : 0,
        audit.overflowPx,
        audit.hasViewportMeta ? 1 : 0,
        urlId,
      );
  }

  /**
   * V2 Faz 16 — persist the in-page accessibility audit (contrast +
   * focus outline) for a URL. Called from the JS-render path when the
   * a11y audit is enabled. Stores the low-contrast element count and a
   * 0/1 focus-suppression flag; NULL stays for pages never audited.
   */
  setUrlA11y(
    urlId: number,
    audit: {
      lowContrast: number;
      sampled: number;
      focusSuppressed: boolean;
      smallFont?: number;
      tapTargetsSmall?: number;
      tapTargetsSampled?: number;
    },
  ): void {
    this.db
      .prepare(
        `UPDATE urls
           SET a11y_low_contrast = ?,
               a11y_focus_suppressed = ?,
               a11y_small_font = ?,
               a11y_tap_targets_small = ?
         WHERE id = ?`,
      )
      .run(
        Math.max(0, Math.round(audit.lowContrast)),
        audit.focusSuppressed ? 1 : 0,
        Math.max(0, Math.round(audit.smallFont ?? 0)),
        Math.max(0, Math.round(audit.tapTargetsSmall ?? 0)),
        urlId,
      );
  }

  /**
   * Persist (or overwrite) the post-JS rendered HTML for a URL.
   * Called when `renderingMode === 'js'` after Playwright finishes
   * navigating the page. The pre-JS body (if captured) stays in
   * `url_sources.body`; this column holds the DOM dump after
   * scripts execute and ajax/wait conditions settle.
   */
  setUrlRenderedBody(
    urlId: number,
    renderedBody: string,
    renderMs: number,
    cap = 1_048_576,
  ): void {
    const fullLength = Buffer.byteLength(renderedBody, 'utf8');
    let stored = renderedBody;
    if (fullLength > cap) {
      stored = truncateUtf8(renderedBody, cap);
    }
    // INSERT-OR-UPDATE — when no row exists yet (storeBodySnapshots was off
    // for the raw HTML), seed an empty `body` so the NOT NULL constraint
    // holds while still recording the rendered DOM.
    this.db
      .prepare(
        `INSERT INTO url_sources (url_id, body, body_length, truncated, rendered_body, rendered_body_length, render_ms)
         VALUES (?, '', 0, 0, ?, ?, ?)
         ON CONFLICT(url_id) DO UPDATE SET
           rendered_body = excluded.rendered_body,
           rendered_body_length = excluded.rendered_body_length,
           render_ms = excluded.render_ms,
           captured_at = CURRENT_TIMESTAMP`,
      )
      .run(urlId, this.bodies.pack(stored), fullLength, renderMs);
  }

  *iterateAllUrls(): IterableIterator<CrawlUrlRow> {
    // Delegates to the keyset-paginated walker rather than repeating a
    // single `.all()` here. This looked like a streamer but wasn't: it
    // materialised every row of a ~190-column table before yielding the
    // first one, so a full-table CSV/JSON/XML export on a large crawl
    // could exhaust Electron's 4 GB heap cap and take the process with
    // it. `categoryWhereClause('all')` is null, so the row set and order
    // are identical — only the memory profile changes.
    yield* this.iterateUrlsByCategory('all');
  }

  /**
   * Yield every broken link (target status 4xx/5xx) for CSV export —
   * the unbounded counterpart of `queryBrokenLinks`, which paginates
   * for the table view. `internal` filters to same-site / off-site
   * targets; `all` walks everything. Same JOIN + ordering as the table
   * so the export matches what the user sees.
   */
  /**
   * Yield every image row for CSV export — the unbounded counterpart of
   * `queryImages` (which paginates for the table view). Applies the same
   * `missingAltOnly` + search filters so the export mirrors what the
   * user sees in the Images tab.
   */
  *iterateImages(options: {
    missingAltOnly?: boolean;
    emptyAltOnly?: boolean;
    missingTitleOnly?: boolean;
    duplicateAltOnly?: boolean;
    search?: string;
    minByteSize?: number;
    sortBy?: ImagesSortKey;
    sortDir?: 'asc' | 'desc';
  } = {}): IterableIterator<ImageRow> {
    const where: string[] = [];
    const args: (string | number)[] = [];
    const minBytes = minByteFilter(options.minByteSize);
    // Per-usage export to match the per-usage Images tab (one row per page).
    if (this.hasImageUsages()) {
      if (options.missingAltOnly) where.push('iu.alt IS NULL AND iu.is_variant = 0');
      if (options.emptyAltOnly) where.push("iu.alt = '' AND iu.is_variant = 0");
      if (options.missingTitleOnly) where.push('iu.has_title = 0 AND iu.is_variant = 0');
      if (options.duplicateAltOnly) where.push(USAGE_DUPLICATE_ALT_PREDICATE);
      if (options.search) {
        const srcSql = urlMatchSql('i.src', options.search, 'contains', args);
        const altSql = textMatchSql('iu.alt', options.search, 'contains', args);
        where.push(`(${srcSql} OR ${altSql})`);
      }
      if (minBytes !== null) {
        where.push(`${IMAGE_BYTE_SIZE_SQL} >= ?`);
        args.push(minBytes);
      }
      const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const rows = this.db
        .prepare(
          `SELECT i.id, i.src, iu.alt AS alt, i.width, i.height, i.is_internal,
                  i.occurrences, u.url AS from_url, iu.from_url_id AS from_url_id,
                  ${IMAGE_BYTE_SIZE_SQL} AS byte_size
             FROM image_usages iu
             JOIN images i ON iu.image_id = i.id
             LEFT JOIN urls u ON iu.from_url_id = u.id
             ${IMAGE_SIZE_JOIN_SQL}
             ${whereSql}
            ${imageOrderBy(options.sortBy, options.sortDir, false)}`,
        )
        .all(...args) as unknown as (ImageRowDb & {
        from_url: string | null;
        from_url_id: number | null;
      })[];
      for (const r of rows) {
        yield {
          id: r.id,
          src: r.src,
          alt: r.alt,
          width: r.width,
          height: r.height,
          isInternal: r.is_internal === 1,
          occurrences: r.occurrences,
          fromUrl: r.from_url ?? null,
          fromUrlId: r.from_url_id ?? null,
          byteSize: r.byte_size ?? null,
        };
      }
      return;
    }

    // Legacy fallback — per distinct image. Probe-only share-card rows
    // (`occurrences = 0`) aren't page images.
    where.push('i.occurrences > 0');
    if (options.missingAltOnly) where.push('i.alt IS NULL');
    if (options.emptyAltOnly) where.push("i.alt = ''");
    if (options.missingTitleOnly) where.push('0');
    if (options.duplicateAltOnly) where.push(DUPLICATE_ALT_PREDICATE);
    if (options.search) {
      const srcSql = urlMatchSql('i.src', options.search, 'contains', args);
      const altSql = textMatchSql('i.alt', options.search, 'contains', args);
      where.push(`(${srcSql} OR ${altSql})`);
    }
    if (minBytes !== null) {
      where.push(`${IMAGE_BYTE_SIZE_SQL} >= ?`);
      args.push(minBytes);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const rows = this.db
      .prepare(
        `SELECT i.*, ${IMAGE_BYTE_SIZE_SQL} AS byte_size
           FROM images i ${IMAGE_SIZE_JOIN_SQL} ${whereSql}
           ${imageOrderBy(options.sortBy, options.sortDir, true)}`,
      )
      .all(...args) as unknown as ImageRowDb[];
    for (const r of rows) {
      yield {
        id: r.id,
        src: r.src,
        alt: r.alt,
        width: r.width,
        height: r.height,
        isInternal: r.is_internal === 1,
        occurrences: r.occurrences,
        fromUrl: null,
        fromUrlId: null,
        byteSize: r.byte_size ?? null,
      };
    }
  }

  *iterateBrokenLinks(
    internal: 'all' | 'internal' | 'external' = 'all',
    search?: string,
  ): IterableIterator<BrokenLinkRow> {
    const where: string[] = [BROKEN_TARGET_SQL];
    if (internal === 'internal') where.push('l.is_internal = 1');
    else if (internal === 'external') where.push('l.is_internal = 0');
    // Same search predicate as `queryBrokenLinks` so the export mirrors the
    // filtered Broken Links grid rather than the whole crawl.
    const args: string[] = [];
    if (search) {
      const fromSql = urlMatchSql('f.url', search, 'contains', args);
      const toSql = urlMatchSql('l.to_url', search, 'contains', args);
      where.push(`(${fromSql} OR ${toSql})`);
    }
    const rows = this.db
      .prepare(
        `SELECT f.id AS from_url_id, f.url AS from_url, f.status_code AS from_status,
                l.to_url AS to_url, t.status_code AS to_status,
                l.anchor, l.rel, l.is_internal
         FROM links l
         JOIN urls f ON l.from_url_id = f.id
         JOIN urls t ON l.to_url = t.url
         WHERE ${where.join(' AND ')}
         ORDER BY t.status_code DESC, f.id, l.id`,
      )
      // Streamed, not `.all()`. This is a generator by signature but used
      // to materialise everything first, and the row count here is
      // broken_targets × linking_pages — a single dead link in a site-wide
      // footer produces one row per page, so a large site turns one broken
      // URL into hundreds of thousands of rows held in memory at once.
      .iterate(...args) as unknown as Iterable<{
      from_url_id: number;
      from_url: string;
      from_status: number | null;
      to_url: string;
      to_status: number | null;
      anchor: string | null;
      rel: string | null;
      is_internal: number;
    }>;
    for (const r of rows) {
      yield {
        fromUrlId: r.from_url_id,
        fromUrl: r.from_url,
        fromStatusCode: r.from_status,
        toUrl: r.to_url,
        toStatusCode: r.to_status,
        anchor: r.anchor,
        rel: r.rel,
        isInternal: r.is_internal === 1,
      };
    }
  }

  *iterateUrlsByIds(ids: number[]): IterableIterator<CrawlUrlRow> {
    if (ids.length === 0) return;
    // Sort then chunk: keeps the yielded rows globally id-ordered while
    // staying under SQLite's ~32 K bound-parameter limit (a large table
    // selection can otherwise throw `too many SQL variables`).
    const CHUNK = 500;
    const sorted = [...ids].sort((a, b) => a - b);
    for (let i = 0; i < sorted.length; i += CHUNK) {
      const slice = sorted.slice(i, i + CHUNK);
      const placeholders = slice.map(() => '?').join(',');
      const rows = this.db
        .prepare(`SELECT * FROM urls WHERE id IN (${placeholders}) ORDER BY id`)
        .all(...slice) as unknown as UrlRowDb[];
      for (const row of rows) {
        yield this.rowFromDb(row);
      }
    }
  }

  /**
   * Yield every URL row that matches a sidebar category filter — same
   * predicate the URL table view uses, so what you see is what you export.
   * `category === 'all'` walks the full urls table.
   */
  *iterateUrlsByCategory(category: UrlCategory): IterableIterator<CrawlUrlRow> {
    // Keyset-paginated so this is a REAL streamer: the previous
    // single `.all()` materialised every matching row up front, which
    // on a 1M-URL export meant hundreds of MB of row objects pinned in
    // the JS heap before the first CSV line was written — squarely
    // inside Electron's 4 GB heap-cap budget. 2000-row batches keep
    // peak memory flat regardless of table size while adding only
    // ~500 statement executions per million rows.
    const where = categoryWhereClause(
      category,
      this.getDisabledIssues(),
      this.getIssueSeverityOverrides(),
    );
    const BATCH = 2000;
    const sql = where
      ? `SELECT * FROM urls WHERE (${where}) AND id > ? ORDER BY id LIMIT ?`
      : 'SELECT * FROM urls WHERE id > ? ORDER BY id LIMIT ?';
    const stmt = this.db.prepare(sql);
    let lastId = 0;
    for (;;) {
      const rows = stmt.all(lastId, BATCH) as unknown as UrlRowDb[];
      if (rows.length === 0) return;
      for (const row of rows) {
        lastId = row.id;
        yield this.rowFromDb(row);
      }
      if (rows.length < BATCH) return;
    }
  }

  /**
   * Yield every URL row matching a full table query — category + search +
   * advanced filter — via the SAME `buildUrlsWhere` the on-screen table
   * uses, keyset-paginated so it streams. The category-only
   * `iterateUrlsByCategory` made the export ignore the active search box and
   * advanced filter, so an export silently contained different rows than the
   * user was looking at. Use this for any export that must match the grid.
   */
  *iterateUrlsByQuery(params: {
    category?: UrlCategory;
    search?: string;
    filter?: AdvancedFilter;
  }): IterableIterator<CrawlUrlRow> {
    const { whereSql, args: baseArgs } = buildUrlsWhere({
      ...params,
      disabledIssues: this.getDisabledIssues(),
      severityOverrides: this.getIssueSeverityOverrides(),
    });
    const BATCH = 2000;
    const sql = whereSql
      ? `SELECT * FROM urls ${whereSql} AND id > ? ORDER BY id LIMIT ?`
      : 'SELECT * FROM urls WHERE id > ? ORDER BY id LIMIT ?';
    const stmt = this.db.prepare(sql);
    let lastId = 0;
    for (;;) {
      const rows = stmt.all(...baseArgs, lastId, BATCH) as unknown as UrlRowDb[];
      if (rows.length === 0) return;
      for (const row of rows) {
        lastId = row.id;
        yield this.rowFromDb(row);
      }
      if (rows.length < BATCH) return;
    }
  }

  /**
   * Yields crawled, indexable, internal HTML URLs in depth-then-id order
   * — the set that belongs in an XML sitemap. Excludes redirects,
   * noindex, canonicalised, blocked, 4xx/5xx, and non-HTML resources.
   */
  *iterateIndexableUrls(): IterableIterator<CrawlUrlRow> {
    // Composite (depth, id) keyset pagination — same real-streaming
    // rationale as iterateUrlsByCategory, but this consumer (the XML
    // sitemap generator) needs depth-then-id order, so the cursor
    // carries both columns.
    const BATCH = 2000;
    const stmt = this.db.prepare(
      `SELECT * FROM urls
       WHERE is_external = 0
         AND content_kind = 'html'
         AND indexability = 'indexable'
         AND status_code >= 200 AND status_code < 300
         AND (depth > ? OR (depth = ? AND id > ?))
       ORDER BY depth, id
       LIMIT ?`,
    );
    let lastDepth = -1;
    let lastId = 0;
    for (;;) {
      const rows = stmt.all(lastDepth, lastDepth, lastId, BATCH) as unknown as UrlRowDb[];
      if (rows.length === 0) return;
      for (const row of rows) {
        lastDepth = (row as unknown as { depth: number }).depth;
        lastId = row.id;
        yield this.rowFromDb(row);
      }
      if (rows.length < BATCH) return;
    }
  }

  /**
   * Compact graph snapshot for the Visualization tab.
   *
   * Returns up to `nodeLimit` internal HTML nodes (top by inlinks) plus
   * every edge between them. Edges to URLs outside the cap are dropped
   * — Cytoscape would crash on dangling edges, and the user only cares
   * about the most-linked subset for sense-making anyway.
   *
   * Cost: two indexed SELECTs + a JOIN. ~200 ms at 100K URLs / 5K cap.
   */
  graphSnapshot(nodeLimit = 1000): {
    nodes: {
      id: number;
      url: string;
      statusCode: number | null;
      depth: number;
      inlinks: number;
      indexability: Indexability;
      lcpTag: string | null;
      lcpResourceUrl: string | null;
      lcpCoverage: number | null;
      linkScore: number | null;
      title: string | null;
      h1: string | null;
      h2Count: number;
      wordCount: number | null;
      outlinks: number;
      followedOutlinks: number;
    }[];
    edges: { source: number; target: number }[];
    /** Total internal HTML URLs in the project (NOT capped by
     *  `nodeLimit`) — the denominator for the visualization tooltip's
     *  "% of Total" inlink share. */
    totalUrls: number;
  } {
    const nodes = this.db
      .prepare(
        `SELECT id, url, status_code, depth, inlinks, indexability,
                lcp_tag, lcp_resource_url, lcp_coverage, link_score,
                title, h1, h2_count, word_count, outlinks
           FROM urls
          WHERE is_external = 0 AND content_kind = 'html'
          ORDER BY inlinks DESC, id ASC
          LIMIT ?`,
      )
      .all(nodeLimit) as {
      id: number;
      url: string;
      status_code: number | null;
      depth: number;
      inlinks: number;
      indexability: Indexability;
      lcp_tag: string | null;
      lcp_resource_url: string | null;
      lcp_coverage: number | null;
      link_score: number | null;
      title: string | null;
      h1: string | null;
      h2_count: number;
      word_count: number | null;
      outlinks: number;
    }[];

    if (nodes.length === 0) return { nodes: [], edges: [], totalUrls: 0 };

    const totalUrls = (
      this.db
        .prepare(
          `SELECT COUNT(*) AS c FROM urls
            WHERE is_external = 0 AND content_kind = 'html'`,
        )
        .get() as { c: number }
    ).c;

    const idByUrl = new Map<string, number>();
    for (const n of nodes) idByUrl.set(n.url, n.id);

    // Pull every edge whose `from_url_id` is in our node set, then
    // filter targets that didn't make the cap (drop instead of fan
    // out to ghost nodes).
    const fromIds = nodes.map((n) => n.id);
    const placeholders = fromIds.map(() => '?').join(',');
    const edgeRows = this.db
      .prepare(
        `SELECT from_url_id AS source, to_url, rel FROM links
          WHERE is_internal = 1 AND from_url_id IN (${placeholders})`,
      )
      .all(...fromIds) as { source: number; to_url: string; rel: string | null }[];

    const edges: { source: number; target: number }[] = [];
    // Followed = distinct internal targets reached by a link whose rel
    // doesn't carry nofollow — the outlinks that actually pass equity.
    // Counted off the same rows we already fetched (no extra query) and
    // BEFORE the node-cap filter, so the number reflects the real page
    // rather than the visible slice of the graph.
    const followedTargets = new Map<number, Set<string>>();
    for (const e of edgeRows) {
      if (e.rel && /\bnofollow\b/i.test(e.rel)) continue;
      let set = followedTargets.get(e.source);
      if (!set) {
        set = new Set<string>();
        followedTargets.set(e.source, set);
      }
      set.add(e.to_url);
    }
    for (const e of edgeRows) {
      const target = idByUrl.get(e.to_url);
      if (target !== undefined && target !== e.source) {
        edges.push({ source: e.source, target });
      }
    }

    return {
      nodes: nodes.map((n) => ({
        id: n.id,
        url: n.url,
        statusCode: n.status_code,
        depth: n.depth,
        inlinks: n.inlinks,
        indexability: n.indexability,
        lcpTag: n.lcp_tag,
        lcpResourceUrl: n.lcp_resource_url,
        lcpCoverage: n.lcp_coverage,
        linkScore: n.link_score,
        title: n.title,
        h1: n.h1,
        h2Count: n.h2_count,
        wordCount: n.word_count,
        outlinks: n.outlinks,
        followedOutlinks: followedTargets.get(n.id)?.size ?? 0,
      })),
      edges,
      totalUrls,
    };
  }

  /**
   * Reconstruct the shortest discovery path from the crawl root (depth 0)
   * to `targetUrlId` — the SF-style "Crawl Path Report". Walks backwards
   * from the target along internal inlinks, preferring at each hop a parent
   * exactly one depth shallower (a BFS-tree parent, which guarantees the
   * shortest path). Falls back to the shallowest available parent when the
   * link graph is irregular (sitemap-discovered pages, redirect chains).
   *
   * Returns the path ordered root → target. `reachedRoot` is false when the
   * walk stalled before depth 0 (e.g. an orphan reachable only via sitemap).
   */
  crawlPath(
    targetUrlId: number,
    maxHops = 60,
  ): {
    path: { id: number; url: string; depth: number; statusCode: number | null }[];
    reachedRoot: boolean;
  } {
    type PathRow = { id: number; url: string; depth: number; status_code: number | null };
    const target = this.db
      .prepare('SELECT id, url, depth, status_code FROM urls WHERE id = ?')
      .get(targetUrlId) as PathRow | undefined;
    if (!target) return { path: [], reachedRoot: false };

    const parentStmt = this.db.prepare(
      `SELECT f.id AS id, f.url AS url, f.depth AS depth, f.status_code AS status_code
         FROM links l
         JOIN urls f ON l.from_url_id = f.id
        WHERE l.to_url = ? AND l.is_internal = 1 AND f.id != ?
        ORDER BY f.depth ASC, f.inlinks DESC
        LIMIT 200`,
    );

    const chain: PathRow[] = [target];
    const seen = new Set<number>([target.id]);
    let cur = target;
    let reachedRoot = cur.depth <= 0;
    while (!reachedRoot && chain.length < maxHops) {
      const parents = parentStmt.all(cur.url, cur.id) as PathRow[];
      const next =
        parents.find((p) => p.depth === cur.depth - 1 && !seen.has(p.id)) ??
        parents.find((p) => p.depth < cur.depth && !seen.has(p.id)) ??
        parents.find((p) => !seen.has(p.id));
      if (!next) break;
      chain.push(next);
      seen.add(next.id);
      cur = next;
      if (cur.depth <= 0) reachedRoot = true;
    }
    chain.reverse();
    return {
      path: chain.map((r) => ({
        id: r.id,
        url: r.url,
        depth: r.depth,
        statusCode: r.status_code,
      })),
      reachedRoot,
    };
  }

  // ===================================================================
  // V2 Faz 2 — Log File Analyzer. Aggregate-on-ingest storage + the
  // crawl × log joins. The desktop main process flattens the core
  // analyzer's Map aggregates into `LogIngestInput` before calling
  // `ingestLogAnalysis`; everything else here is read-side.
  // ===================================================================

  /** Cumulatively merge one analyzed log file's aggregates into the DB. */
  ingestLogAnalysis(input: LogIngestInput): LogImportSummary {
    const f = input.file;
    this.db.exec('BEGIN');
    try {
      const ins = this.db
        .prepare(
          `INSERT INTO log_ingests
             (file_path, file_name, format, total_lines, parsed_lines, skipped_lines, min_ts, max_ts)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          f.filePath,
          f.fileName,
          f.format,
          f.totalLines,
          f.parsedLines,
          f.skippedLines,
          f.minTs,
          f.maxTs,
        );

      const upUrl = this.db.prepare(
        `INSERT INTO log_url_stats
           (path, total_hits, bot_hits, googlebot_hits, bingbot_hits, yandexbot_hits, other_bot_hits, last_status, first_ts, last_ts)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(path) DO UPDATE SET
           total_hits     = total_hits + excluded.total_hits,
           bot_hits       = bot_hits + excluded.bot_hits,
           googlebot_hits = googlebot_hits + excluded.googlebot_hits,
           bingbot_hits   = bingbot_hits + excluded.bingbot_hits,
           yandexbot_hits = yandexbot_hits + excluded.yandexbot_hits,
           other_bot_hits = other_bot_hits + excluded.other_bot_hits,
           last_status = CASE
             WHEN excluded.last_ts IS NULL THEN last_status
             WHEN last_ts IS NULL OR excluded.last_ts >= last_ts THEN excluded.last_status
             ELSE last_status END,
           first_ts = CASE
             WHEN first_ts IS NULL THEN excluded.first_ts
             WHEN excluded.first_ts IS NULL THEN first_ts
             ELSE MIN(first_ts, excluded.first_ts) END,
           last_ts = CASE
             WHEN last_ts IS NULL THEN excluded.last_ts
             WHEN excluded.last_ts IS NULL THEN last_ts
             ELSE MAX(last_ts, excluded.last_ts) END`,
      );
      for (const u of input.urlStats) {
        upUrl.run(
          u.path,
          u.totalHits,
          u.botHits,
          u.googlebotHits,
          u.bingbotHits,
          u.yandexbotHits,
          u.otherBotHits,
          u.lastStatus,
          u.firstTs,
          u.lastTs,
        );
      }

      const upDaily = this.db.prepare(
        `INSERT INTO log_daily (day, bucket, hits) VALUES (?, ?, ?)
         ON CONFLICT(day, bucket) DO UPDATE SET hits = hits + excluded.hits`,
      );
      for (const d of input.daily) upDaily.run(d.day, d.bucket, d.hits);

      const upStatus = this.db.prepare(
        `INSERT INTO log_status (status, count, bot_count) VALUES (?, ?, ?)
         ON CONFLICT(status) DO UPDATE SET
           count = count + excluded.count,
           bot_count = bot_count + excluded.bot_count`,
      );
      for (const s of input.status) upStatus.run(s.status, s.count, s.botCount);

      const upBot = this.db.prepare(
        `INSERT INTO log_bots (bot, family, hits, total_ips, verified_ips, verifiable)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(bot) DO UPDATE SET
           hits = hits + excluded.hits,
           total_ips = total_ips + excluded.total_ips,
           verified_ips = verified_ips + excluded.verified_ips,
           verifiable = excluded.verifiable`,
      );
      for (const b of input.bots) {
        upBot.run(b.bot, b.family, b.hits, b.totalIps, b.verifiedIps, b.verifiable ? 1 : 0);
      }

      const upUrlBot = this.db.prepare(
        `INSERT INTO log_url_bot (path, bot, hits) VALUES (?, ?, ?)
         ON CONFLICT(path, bot) DO UPDATE SET hits = hits + excluded.hits`,
      );
      for (const ub of input.urlBots) upUrlBot.run(ub.path, ub.bot, ub.hits);

      const insThreat = this.db.prepare(
        `INSERT INTO log_threats
           (ingest_id, ts, ip, method, path, decoded, status, bytes, user_agent, referer, bot,
            category, rules, score, evidence, ip_owner)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const ingestId = ins.lastInsertRowid as number;
      for (const t of input.threats) {
        insThreat.run(
          ingestId,
          t.ts,
          t.ip,
          t.method,
          t.path,
          t.decoded,
          t.status,
          t.bytes,
          t.userAgent,
          t.referer,
          t.bot,
          t.category,
          t.rules.join(','),
          t.score,
          t.evidence,
          t.ipOwner,
        );
      }
      if (input.threatsDropped && input.threatsDropped > 0) {
        this.db
          .prepare('UPDATE log_ingests SET threats_dropped = ? WHERE id = ?')
          .run(input.threatsDropped, ingestId);
      }

      this.db.exec('COMMIT');
      const row = this.db
        .prepare('SELECT ingested_at FROM log_ingests WHERE id = ?')
        .get(ins.lastInsertRowid as number) as { ingested_at: string } | undefined;
      return {
        filePath: f.filePath,
        fileName: f.fileName,
        format: f.format,
        totalLines: f.totalLines,
        parsedLines: f.parsedLines,
        skippedLines: f.skippedLines,
        minTs: f.minTs,
        maxTs: f.maxTs,
        ingestedAt: row?.ingested_at ?? '',
      };
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  /** True when at least one log file has been ingested. */
  hasLogData(): boolean {
    const r = this.db.prepare('SELECT COUNT(*) AS n FROM log_ingests').get() as { n: number };
    return r.n > 0;
  }

  /** Top-level roll-up across every ingested log file. */
  getLogOverview(): LogOverview {
    const files = (
      this.db
        .prepare(
          `SELECT file_path, file_name, format, total_lines, parsed_lines, skipped_lines, min_ts, max_ts, ingested_at
             FROM log_ingests ORDER BY id DESC`,
        )
        .all() as {
        file_path: string;
        file_name: string;
        format: string;
        total_lines: number;
        parsed_lines: number;
        skipped_lines: number;
        min_ts: number | null;
        max_ts: number | null;
        ingested_at: string;
      }[]
    ).map((r) => ({
      filePath: r.file_path,
      fileName: r.file_name,
      format: r.format as LogImportSummary['format'],
      totalLines: r.total_lines,
      parsedLines: r.parsed_lines,
      skippedLines: r.skipped_lines,
      minTs: r.min_ts,
      maxTs: r.max_ts,
      ingestedAt: r.ingested_at,
    }));

    const agg = this.db
      .prepare(
        `SELECT
            COALESCE(SUM(total_hits), 0) AS total,
            COALESCE(SUM(bot_hits), 0) AS bots,
            COUNT(*) AS urls
           FROM log_url_stats`,
      )
      .get() as { total: number; bots: number; urls: number };
    const span = this.db
      .prepare('SELECT MIN(min_ts) AS lo, MAX(max_ts) AS hi FROM log_ingests')
      .get() as { lo: number | null; hi: number | null };

    // Estimate verified bot hits: per bot, scale its hits by the
    // verified-IP fraction (0 when no IPs / not verifiable).
    const botRows = this.db
      .prepare('SELECT hits, total_ips, verified_ips FROM log_bots')
      .all() as { hits: number; total_ips: number; verified_ips: number }[];
    let verifiedBotHits = 0;
    for (const b of botRows) {
      if (b.total_ips > 0 && b.verified_ips > 0) {
        verifiedBotHits += Math.round((b.hits * b.verified_ips) / b.total_ips);
      }
    }

    const threats = this.db
      .prepare('SELECT COUNT(*) AS hits, COUNT(DISTINCT ip) AS ips FROM log_threats')
      .get() as { hits: number; ips: number };

    return {
      hasData: files.length > 0,
      files,
      totalHits: agg.total,
      botHits: agg.bots,
      humanHits: Math.max(0, agg.total - agg.bots),
      verifiedBotHits,
      distinctUrls: agg.urls,
      minTs: span.lo,
      maxTs: span.hi,
      threatHits: threats.hits,
      threatIps: threats.ips,
    };
  }

  /** Per-bot roll-up (item 5). */
  getLogBots(): LogBotRow[] {
    return (
      this.db
        .prepare(
          `SELECT bot, family, hits, total_ips, verified_ips, verifiable
             FROM log_bots ORDER BY hits DESC, bot ASC`,
        )
        .all() as {
        bot: string;
        family: string;
        hits: number;
        total_ips: number;
        verified_ips: number;
        verifiable: number;
      }[]
    ).map((r) => ({
      bot: r.bot,
      family: r.family,
      hits: r.hits,
      totalIps: r.total_ips,
      verifiedIps: r.verified_ips,
      verifiable: r.verifiable === 1,
    }));
  }

  /** Response-code distribution from the log (item 8). */
  getLogStatusDistribution(): LogStatusRow[] {
    return this.db
      .prepare('SELECT status, count, bot_count AS botCount FROM log_status ORDER BY status ASC')
      .all() as { status: number; count: number; botCount: number }[];
  }

  /** Daily bot/human hit trend (item 10). */
  getLogTrend(): LogTrendRow[] {
    return this.db
      .prepare('SELECT day, bucket, hits FROM log_daily ORDER BY day ASC, bucket ASC')
      .all() as { day: string; bucket: string; hits: number }[];
  }

  /** Build a Set of crawled internal-URL paths (pathname + search). */
  private crawlInternalPathSet(): Set<string> {
    const rows = this.db
      .prepare('SELECT url FROM urls WHERE is_external = 0')
      .all() as { url: string }[];
    const set = new Set<string>();
    for (const r of rows) {
      const p = urlToPath(r.url);
      if (p) set.add(p);
    }
    return set;
  }

  /**
   * Paginated per-URL log activity (items 6, 9, 11). `filter` `orphans`
   * keeps only paths NOT crawled; `crawled` the inverse; `bots` only
   * bot-touched paths. The crawl membership join is done in JS.
   */
  queryLogUrlStats(input: LogUrlStatsInput): LogUrlStatsResult {
    const limit = Math.max(1, Math.min(input.limit, 1000));
    const offset = Math.max(0, input.offset);
    const filter = input.filter ?? 'all';
    const sortCol =
      input.sortBy === 'botHits'
        ? 'bot_hits'
        : input.sortBy === 'googlebotHits'
          ? 'googlebot_hits'
          : input.sortBy === 'lastHitAt'
            ? 'last_ts'
            : 'total_hits';
    const where: string[] = [];
    const args: (string | number)[] = [];
    if (input.search && input.search.trim()) {
      where.push(urlMatchSql('path', input.search.trim(), 'contains', args));
    }
    if (filter === 'bots') where.push('bot_hits > 0');
    const statusClass = input.status ?? 'all';
    if (statusClass !== 'all') {
      // `last_status` is the only status the aggregate keeps; a NULL means
      // the line had no parseable status and is excluded rather than
      // silently counted as a match.
      const base = Number(statusClass[0]) * 100;
      where.push('last_status >= ? AND last_status < ?');
      args.push(base, base + 100);
    }
    if (input.bot && input.bot.trim()) {
      // Per-named-bot filter — only paths this specific bot hit.
      where.push(
        'EXISTS (SELECT 1 FROM log_url_bot b WHERE b.path = log_url_stats.path AND b.bot = ? AND b.hits > 0)',
      );
      args.push(input.bot.trim());
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const orderSql = `ORDER BY ${sortCol} DESC, path ASC`;

    const needsJoin = filter === 'orphans' || filter === 'crawled';
    // Always needed — even non-join filters set the per-row `inCrawl` flag.
    const crawlPaths = this.crawlInternalPathSet();

    if (!needsJoin) {
      const total = (
        this.db.prepare(`SELECT COUNT(*) AS n FROM log_url_stats ${whereSql}`).get(...args) as {
          n: number;
        }
      ).n;
      const rows = this.db
        .prepare(`SELECT * FROM log_url_stats ${whereSql} ${orderSql} LIMIT ? OFFSET ?`)
        .all(...args, limit, offset) as LogUrlStatDbRow[];
      return { rows: rows.map((r) => toLogUrlStatRow(r, crawlPaths)), total };
    }

    // Membership filter requires the JS join — fetch a bounded candidate
    // set (sorted), filter, then slice for pagination.
    const JOIN_CAP = 100_000;
    const candidates = this.db
      .prepare(`SELECT * FROM log_url_stats ${whereSql} ${orderSql} LIMIT ?`)
      .all(...args, JOIN_CAP) as LogUrlStatDbRow[];
    const matched = candidates.filter((r) => {
      const inCrawl = crawlPaths.has(r.path);
      return filter === 'orphans' ? !inCrawl : inCrawl;
    });
    const page = matched.slice(offset, offset + limit);
    return {
      rows: page.map((r) => toLogUrlStatRow(r, crawlPaths)),
      total: matched.length,
    };
  }

  /** Crawl budget — crawled URLs ranked by Googlebot hit count (item 7). */
  getLogCrawlBudget(limit = 200): LogCrawlBudgetRow[] {
    const logMap = new Map<string, LogUrlStatDbRow>();
    const logRows = this.db
      .prepare('SELECT * FROM log_url_stats WHERE bot_hits > 0')
      .all() as LogUrlStatDbRow[];
    for (const r of logRows) logMap.set(r.path, r);

    const crawlRows = this.db
      .prepare(
        `SELECT url, status_code, indexability, depth FROM urls
          WHERE is_external = 0 AND content_kind = 'html'`,
      )
      .all() as {
      url: string;
      status_code: number | null;
      indexability: string | null;
      depth: number | null;
    }[];

    const out: LogCrawlBudgetRow[] = [];
    for (const c of crawlRows) {
      const p = urlToPath(c.url);
      if (!p) continue;
      const stat = logMap.get(p);
      if (!stat || stat.googlebot_hits === 0) continue;
      out.push({
        url: c.url,
        path: p,
        googlebotHits: stat.googlebot_hits,
        botHits: stat.bot_hits,
        totalHits: stat.total_hits,
        statusCode: c.status_code,
        indexability: c.indexability,
        depth: c.depth,
      });
    }
    out.sort((a, b) => b.googlebotHits - a.googlebotHits || b.totalHits - a.totalHits);
    return out.slice(0, Math.max(1, Math.min(limit, 5000)));
  }

  /** Log URLs absent from the crawl, eligible to be seeded (item 12). */
  getLogDiscovery(limit = 500): LogDiscoveryRow[] {
    const crawlPaths = this.crawlInternalPathSet();
    const rows = this.db
      .prepare(
        `SELECT path, total_hits, bot_hits FROM log_url_stats
          ORDER BY bot_hits DESC, total_hits DESC LIMIT ?`,
      )
      .all(Math.max(1, Math.min(limit, 50_000)) * 4) as {
      path: string;
      total_hits: number;
      bot_hits: number;
    }[];
    const out: LogDiscoveryRow[] = [];
    for (const r of rows) {
      if (crawlPaths.has(r.path)) continue;
      // Only seed real page paths (skip static assets / querystring noise
      // is left to the crawler's own scope rules at enqueue time).
      out.push({ path: r.path, totalHits: r.total_hits, botHits: r.bot_hits });
      if (out.length >= Math.max(1, Math.min(limit, 50_000))) break;
    }
    return out;
  }

  /** Crawled internal pathnames (query stripped) for the threat-target join. */
  private crawlInternalPathnameSet(): Set<string> {
    const set = new Set<string>();
    for (const p of this.crawlInternalPathSet()) {
      const q = p.indexOf('?');
      set.add(q >= 0 ? p.slice(0, q) : p);
    }
    return set;
  }

  /**
   * Suspicious Requests — paginated flagged log lines. Filters compose;
   * `search` covers the decoded target, the IP and the user-agent. The
   * crawl join (`targetInCrawl`) compares the target's pathname with the
   * crawled internal URLs, so a payload aimed at a real page reads
   * differently from a blind probe for a file that never existed.
   */
  queryLogThreats(input: LogThreatsInput): LogThreatsResult {
    const limit = Math.max(1, Math.min(input.limit, 1000));
    const offset = Math.max(0, input.offset);
    const where: string[] = [];
    const args: (string | number)[] = [];
    const search = input.search?.trim();
    if (search) {
      where.push('(decoded LIKE ? OR ip LIKE ? OR user_agent LIKE ?)');
      const like = `%${search}%`;
      args.push(like, like, like);
    }
    if (input.category && input.category !== 'all') {
      where.push('category = ?');
      args.push(input.category);
    }
    if (input.ip && input.ip.trim()) {
      where.push('ip = ?');
      args.push(input.ip.trim());
    }
    const cls = input.status ?? 'all';
    if (cls !== 'all') {
      const lo = Number(cls[0]) * 100;
      where.push('status >= ? AND status < ?');
      args.push(lo, lo + 100);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const orderSql =
      input.sortBy === 'score'
        ? 'ORDER BY score DESC, ts DESC, id DESC'
        : input.sortBy === 'status'
          ? 'ORDER BY status ASC, ts DESC, id DESC'
          : 'ORDER BY ts DESC, id DESC';
    const total = (
      this.db.prepare(`SELECT COUNT(*) AS n FROM log_threats ${whereSql}`).get(...args) as {
        n: number;
      }
    ).n;
    const rows = this.db
      .prepare(`SELECT * FROM log_threats ${whereSql} ${orderSql} LIMIT ? OFFSET ?`)
      .all(...args, limit, offset) as LogThreatDbRow[];
    const crawled = this.crawlInternalPathnameSet();
    return { rows: rows.map((r) => toLogThreatRow(r, crawled)), total };
  }

  /** Roll-up above the Suspicious Requests table: totals, per-category
   *  counts, the busiest senders, and whether any ingest hit the cap. */
  getLogThreatSummary(topIps = 25): LogThreatSummary {
    const tot = this.db
      .prepare(
        `SELECT COUNT(*) AS hits,
                COUNT(DISTINCT ip) AS ips,
                COALESCE(SUM(CASE WHEN status >= 200 AND status < 300 THEN 1 ELSE 0 END), 0) AS served
           FROM log_threats`,
      )
      .get() as { hits: number; ips: number; served: number };
    const byCategory = this.db
      .prepare(
        `SELECT category, COUNT(*) AS hits, COUNT(DISTINCT ip) AS ips
           FROM log_threats GROUP BY category ORDER BY hits DESC, category ASC`,
      )
      .all() as { category: LogThreatCategory; hits: number; ips: number }[];
    const dropped = this.db
      .prepare('SELECT COALESCE(SUM(threats_dropped), 0) AS n FROM log_ingests')
      .get() as { n: number };
    return {
      totalHits: tot.hits,
      distinctIps: tot.ips,
      servedHits: tot.served,
      byCategory,
      topIps: this.getLogThreatIps(topIps),
      capHit: dropped.n > 0,
    };
  }

  /** Senders of flagged requests, busiest first. A large `limit` serves the
   *  blocklist export; the tab's IP panel asks for the top few dozen. */
  getLogThreatIps(limit = 25): LogThreatIpRow[] {
    const rows = this.db
      .prepare(
        `SELECT ip,
                COUNT(*) AS hits,
                GROUP_CONCAT(DISTINCT category) AS categories,
                MIN(ts) AS first_ts,
                MAX(ts) AS last_ts,
                COALESCE(SUM(CASE WHEN status >= 200 AND status < 300 THEN 1 ELSE 0 END), 0) AS served,
                MAX(bot) AS bot,
                MAX(ip_owner) AS ip_owner
           FROM log_threats
          WHERE ip IS NOT NULL
          GROUP BY ip
          ORDER BY hits DESC, last_ts DESC
          LIMIT ?`,
      )
      .all(Math.max(1, Math.min(limit, 100_000))) as {
      ip: string;
      hits: number;
      categories: string;
      first_ts: number | null;
      last_ts: number | null;
      served: number;
      bot: string | null;
      ip_owner: string | null;
    }[];
    return rows.map((r) => ({
      ip: r.ip,
      hits: r.hits,
      categories: r.categories.split(',').filter(Boolean) as LogThreatCategory[],
      firstTs: r.first_ts,
      lastTs: r.last_ts,
      servedHits: r.served,
      bot: r.bot,
      ipOwner: r.ip_owner,
    }));
  }

  /** Wipe every ingested log aggregate. Nests inside `reset()`'s
   *  transaction, so it must not open its own with a bare BEGIN. */
  clearLogData(): void {
    this.runInTransaction(() => {
      this.db.exec(
        `DELETE FROM log_threats;
         DELETE FROM log_url_stats;
         DELETE FROM log_url_bot;
         DELETE FROM log_daily;
         DELETE FROM log_status;
         DELETE FROM log_bots;
         DELETE FROM log_ingests;`,
      );
    });
  }

  /**
   * Top anchor texts across all internal links, ranked by frequency.
   * Used by the Visualization tab's anchor-text word cloud.
   */
  topAnchorTexts(limit = 200): { anchor: string; count: number }[] {
    return this.db
      .prepare(
        `SELECT anchor, COUNT(*) AS count FROM links
          WHERE is_internal = 1 AND anchor IS NOT NULL AND anchor != ''
          GROUP BY anchor
          ORDER BY count DESC, anchor ASC
          LIMIT ?`,
      )
      .all(limit) as { anchor: string; count: number }[];
  }

  /**
   * Lightweight `(url, value)` pair lookup used by the HTML report's
   * top-N tables. `column` is restricted to numeric URL columns (the
   * UI never wires this from user input). Direction is fixed DESC since
   * every callsite wants "top by metric".
   */
  /** Internal HTML pages whose outlink count exceeds `threshold`, most links first. */
  pagesOverLinkLimit(threshold: number, limit: number): { url: string; value: number | null }[] {
    return this.db
      .prepare(
        `SELECT url, outlinks AS value FROM urls
          WHERE is_external = 0 AND content_kind = 'html' AND outlinks > ?
          ORDER BY outlinks DESC, url ASC LIMIT ?`,
      )
      .all(Math.max(0, Math.floor(threshold)), Math.max(1, Math.floor(limit))) as {
      url: string;
      value: number | null;
    }[];
  }

  /**
   * Every stored link edge, keyset-paginated so a million-link site streams
   * at flat memory. `scope` splits by the link's `is_internal` flag.
   */
  *iterateLinks(scope: 'internal' | 'external'): IterableIterator<LinkExportRow> {
    const stmt = this.db.prepare(
      `SELECT l.id, f.url AS from_url, l.to_url, t.status_code AS to_status,
              l.anchor, l.rel, l.type, l.target, l.alt_text,
              l.link_position, l.link_path, l.link_origin
         FROM links l
         JOIN urls f ON l.from_url_id = f.id
         LEFT JOIN urls t ON l.to_url = t.url
        WHERE l.is_internal = ? AND l.id > ?
        ORDER BY l.id ASC LIMIT 2000`,
    );
    const isInternal = scope === 'internal' ? 1 : 0;
    let lastId = 0;
    for (;;) {
      const rows = stmt.all(isInternal, lastId) as unknown as (LinkExportRow & { id: number })[];
      if (rows.length === 0) return;
      for (const r of rows) {
        lastId = r.id;
        yield r;
      }
      if (rows.length < 2000) return;
    }
  }

  /**
   * The first `limit` URLs (crawl order) each issue category flags — what
   * the HTML / PDF report lists under every issue. One bounded query per
   * category, through the same predicate as the sidebar filter, so the
   * report shows exactly the rows a click on the issue would. Callers pass
   * only categories with a non-zero count: a category that matches nothing
   * still scans the table. Read-only, so the desktop runs it on the reader
   * worker.
   */
  issueUrlSamples(
    categories: readonly UrlCategory[],
    limit: number,
  ): Record<string, IssueUrlSample[]> {
    const disabled = this.getDisabledIssues();
    const overrides = this.getIssueSeverityOverrides();
    const cap = Math.max(1, Math.min(1_000, Math.floor(limit) || 1));
    const out: Record<string, IssueUrlSample[]> = {};
    for (const category of categories) {
      const where = categoryWhereClause(category, disabled, overrides);
      if (!where) continue;
      out[category] = (
        this.db
          .prepare(
            `SELECT url, status_code, indexability FROM urls
              WHERE (${where})
              ORDER BY id
              LIMIT ?`,
          )
          .all(cap) as unknown as {
          url: string;
          status_code: number | null;
          indexability: string | null;
        }[]
      ).map((r) => ({ url: r.url, statusCode: r.status_code, indexability: r.indexability }));
    }
    return out;
  }

  topUrlsBy(
    column: 'response_time_ms' | 'depth' | 'outlinks' | 'inlinks' | 'content_length',
    limit: number,
    direction: 'asc' | 'desc' = 'desc',
  ): { url: string; value: number | null }[] {
    // For ASC ("least-linked") we exclude URLs with `column = 0` so the
    // user gets a list of weakly-linked indexable pages, not unlinked
    // ones — orphans are surfaced through their own filters/reports.
    const minClause = direction === 'asc' ? `AND ${column} > 0` : '';
    const order = direction === 'asc' ? 'ASC' : 'DESC';
    return this.db
      .prepare(
        `SELECT url, ${column} AS value FROM urls
          WHERE is_external = 0 AND content_kind = 'html'
            AND ${column} IS NOT NULL
            ${minClause}
          ORDER BY ${column} ${order}, url ASC
          LIMIT ?`,
      )
      .all(limit) as { url: string; value: number | null }[];
  }

  /**
   * External-domain health rollup. Aggregates every external URL we
   * probed (via link extraction) by host, surfacing the per-domain
   * success/error split, average response time, and error-rate %. Sorted
   * by `errorCount DESC, totalUrls DESC` so the worst offenders top.
   *
   * Used by the "Outgoing External Link Health" report — actionable
   * signal: a partner / CDN / 3rd-party widget whose error rate spikes is
   * the single most useful external-link metric for SEO.
   */
  externalDomainHealth(
    limit = 100,
  ): {
    domain: string;
    totalUrls: number;
    successCount: number;
    errorCount: number;
    avgResponseTimeMs: number | null;
    errorRatePercent: number;
  }[] {
    // Grouping by URL substring is faster than parsing per-row in JS for
    // large datasets — we extract the host between `://` and the next `/`
    // / `?` / `#`. Pages we never probed (status_code IS NULL) are skipped
    // so we don't penalise a slow crawl.
    const rows = this.db
      .prepare(
        `WITH parsed AS (
           SELECT
             LOWER(
               SUBSTR(
                 url,
                 INSTR(url, '://') + 3,
                 CASE
                   WHEN INSTR(SUBSTR(url, INSTR(url, '://') + 3), '/') > 0
                     THEN INSTR(SUBSTR(url, INSTR(url, '://') + 3), '/') - 1
                   ELSE LENGTH(url)
                 END
               )
             ) AS domain,
             status_code,
             response_time_ms
           FROM urls
           WHERE is_external = 1 AND status_code IS NOT NULL
         )
         SELECT
           domain,
           COUNT(*) AS total,
           SUM(CASE WHEN status_code >= 200 AND status_code < 400 THEN 1 ELSE 0 END) AS success,
           SUM(CASE WHEN status_code >= 400 THEN 1 ELSE 0 END) AS errors,
           AVG(response_time_ms) AS avg_rt
         FROM parsed
         WHERE domain != ''
         GROUP BY domain
         ORDER BY errors DESC, total DESC
         LIMIT ?`,
      )
      .all(limit) as {
      domain: string;
      total: number;
      success: number;
      errors: number;
      avg_rt: number | null;
    }[];
    return rows.map((r) => ({
      domain: r.domain,
      totalUrls: r.total,
      successCount: r.success,
      errorCount: r.errors,
      avgResponseTimeMs: r.avg_rt === null ? null : Math.round(r.avg_rt),
      errorRatePercent: r.total > 0 ? Math.round((r.errors / r.total) * 1000) / 10 : 0,
    }));
  }

  /**
   * Distinct HTTPS hosts (with crawled URLs) that haven't been TLS-
   * probed yet. The post-crawl `runTlsCertProbes` pass uses this to do
   * one TLS handshake per origin instead of one per URL.
   */
  unprobedHttpsHosts(limit = 10_000): string[] {
    const rows = this.db
      .prepare(
        `SELECT DISTINCT
            LOWER(SUBSTR(url, 9, INSTR(SUBSTR(url, 9), '/') - 1)) AS host
           FROM urls
          WHERE is_external = 0
            AND status_code IS NOT NULL
            AND url LIKE 'https://%'
          LIMIT ?`,
      )
      .all(limit) as { host: string }[];
    // A row without `legacy_protocol` predates the legacy-TLS handshake
    // (migration 101): probe it again so the TLS 1.0 / 1.1 and weak
    // signature checks get data.
    const knownHosts = new Set(
      (
        this.db
          .prepare('SELECT host FROM host_certs WHERE legacy_protocol IS NOT NULL')
          .all() as { host: string }[]
      ).map((r) => r.host),
    );
    return rows
      .map((r) => r.host)
      .filter((h) => h && h.length > 0 && !knownHosts.has(h));
  }

  /**
   * Persist (or refresh) a single host's TLS-probe result. `probeStatus`
   * convention: 200 = handshake OK + cert read, 0 = error / timeout.
   */
  setHostCert(input: {
    host: string;
    port?: number;
    validFrom: string | null;
    validTo: string | null;
    daysUntilExpiry: number | null;
    issuer: string | null;
    subject: string | null;
    signatureAlgorithm: string | null;
    protocol: string | null;
    /** `TLSv1` / `TLSv1.1` when the server still accepts it, `refused`,
     *  or `untested` when the legacy handshake could not be tried. */
    legacyProtocol?: string | null;
    chainLength?: number | null;
    chainSubjects?: string[] | null;
    probeStatus: number;
    probeError: string | null;
  }): void {
    this.db
      .prepare(
        `INSERT INTO host_certs (
           host, port, valid_from, valid_to, days_until_expiry,
           issuer, subject, signature_algorithm, protocol, legacy_protocol,
           chain_length, chain_subjects,
           probe_status, probe_error, probed_at
         ) VALUES (
           :host, :port, :valid_from, :valid_to, :days_until_expiry,
           :issuer, :subject, :signature_algorithm, :protocol, :legacy_protocol,
           :chain_length, :chain_subjects,
           :probe_status, :probe_error, CURRENT_TIMESTAMP
         )
         ON CONFLICT(host) DO UPDATE SET
           valid_from = excluded.valid_from,
           valid_to = excluded.valid_to,
           days_until_expiry = excluded.days_until_expiry,
           issuer = excluded.issuer,
           subject = excluded.subject,
           signature_algorithm = excluded.signature_algorithm,
           protocol = excluded.protocol,
           legacy_protocol = excluded.legacy_protocol,
           chain_length = excluded.chain_length,
           chain_subjects = excluded.chain_subjects,
           probe_status = excluded.probe_status,
           probe_error = excluded.probe_error,
           probed_at = CURRENT_TIMESTAMP`,
      )
      .run({
        host: input.host,
        port: input.port ?? 443,
        valid_from: input.validFrom,
        valid_to: input.validTo,
        days_until_expiry: input.daysUntilExpiry,
        issuer: input.issuer,
        subject: input.subject,
        signature_algorithm: input.signatureAlgorithm,
        protocol: input.protocol,
        legacy_protocol: input.legacyProtocol ?? 'untested',
        chain_length: input.chainLength ?? null,
        chain_subjects:
          input.chainSubjects && input.chainSubjects.length > 0
            ? JSON.stringify(input.chainSubjects)
            : null,
        probe_status: input.probeStatus,
        probe_error: input.probeError,
      });
  }

  /**
   * Return distinct manifest URLs referenced by indexable HTML 2xx
   * pages that don't yet have manifest data filled in. The post-crawl
   * `runManifestProbes` pass walks this list once.
   */
  unprobedManifestUrls(limit = 1000): string[] {
    const rows = this.db
      .prepare(
        `SELECT DISTINCT manifest_url AS u
           FROM urls
          WHERE manifest_url IS NOT NULL
            AND manifest_url != ''
            AND is_external = 0
            AND content_kind = 'html'
            AND status_code >= 200 AND status_code < 300
            AND (manifest_json IS NULL OR manifest_json = '')
          LIMIT ?`,
      )
      .all(limit) as { u: string }[];
    return rows.map((r) => r.u).filter((u) => typeof u === 'string' && u.length > 0);
  }

  /**
   * Stamp parsed manifest fields onto every URL that referenced this
   * `manifest_url`. A single manifest is typically shared site-wide,
   * so this is a one-fetch fan-out write.
   */
  setManifestForReferrers(input: {
    manifestUrl: string;
    rawJson: string | null;
    themeColor: string | null;
    shortName: string | null;
    display: string | null;
    scope: string | null;
    iconCount: number;
  }): void {
    this.db
      .prepare(
        `UPDATE urls
            SET manifest_json = :json,
                manifest_theme_color = :theme,
                manifest_short_name = :short_name,
                manifest_display = :display,
                manifest_scope = :scope,
                manifest_icon_count = :icons
          WHERE manifest_url = :url`,
      )
      .run({
        url: input.manifestUrl,
        json: input.rawJson,
        theme: input.themeColor,
        short_name: input.shortName,
        display: input.display,
        scope: input.scope,
        icons: input.iconCount,
      });
  }

  /**
   * V2 Faz 16 — internal 2xx PDFs whose metadata hasn't been probed yet
   * (`pdf_probe_status IS NULL`). A failed/empty probe sets the status
   * (0 / negative) so the row drops out of this set and isn't re-fetched
   * next crawl. PDFs are their own URL rows, so this is a plain per-row
   * update (no fan-out, unlike manifests/images).
   */
  /**
   * Pages the mobile-parity probe re-fetches: indexable internal HTML,
   * most-linked first so the sample covers what matters. `limit` 0 = all.
   * Returns the crawl's own values for the fields the probe compares.
   */
  pagesForMobileParity(limit: number): MobileParitySource[] {
    const cap = limit > 0 ? Math.floor(limit) : 2_000_000_000;
    return this.db
      .prepare(
        `SELECT url, status_code, title, h1, meta_description,
                ${CANONICAL_CMP} AS canonical, meta_robots, word_count, outlinks
           FROM urls
          WHERE is_external = 0 AND content_kind = 'html'
            AND status_code >= 200 AND status_code < 300
            AND indexability = 'indexable'
          ORDER BY inlinks DESC, id ASC
          LIMIT ?`,
      )
      .all(cap) as unknown as MobileParitySource[];
  }

  /** Stores the parity probe's verdict for a page; `null` = identical. */
  setMobileParity(url: string, diff: MobileParityDiff | null): void {
    this.db
      .prepare('UPDATE urls SET mobile_parity = ?, mobile_parity_diff = ? WHERE url = ?')
      .run(diff ? JSON.stringify(diff) : null, diff ? diff.fields.length : 0, url);
  }

  /** Pages with parity differences, most differing fields first (report). */
  mobileParityReport(limit: number): { url: string; value: number | null }[] {
    return this.db
      .prepare(
        `SELECT url, mobile_parity_diff AS value FROM urls
          WHERE is_external = 0 AND mobile_parity_diff > 0
          ORDER BY mobile_parity_diff DESC, inlinks DESC, url ASC LIMIT ?`,
      )
      .all(Math.max(1, Math.floor(limit))) as { url: string; value: number | null }[];
  }

  /**
   * Stored page bodies of indexable internal HTML pages, for corpus-wide
   * text analysis (Top Words with body text). Keyset-paginated so a large
   * site never pins more than a page of bodies at once.
   */
  *iterateStoredBodies(): IterableIterator<{ url: string; body: string }> {
    const stmt = this.db.prepare(
      `SELECT u.id, u.url, s.body
         FROM url_sources s
         JOIN urls u ON u.id = s.url_id
        WHERE u.is_external = 0 AND u.content_kind = 'html'
          AND u.status_code BETWEEN 200 AND 299 AND u.indexability = 'indexable'
          AND u.id > ?
        ORDER BY u.id ASC LIMIT 200`,
    );
    let lastId = 0;
    for (;;) {
      const rows = stmt.all(lastId) as unknown as {
        id: number;
        url: string;
        body: string | Uint8Array;
      }[];
      if (rows.length === 0) return;
      for (const r of rows) {
        lastId = r.id;
        const body = this.bodies.unpack(r.body);
        if (body) yield { url: r.url, body };
      }
      if (rows.length < 200) return;
    }
  }

  unprobedPdfUrls(limit = 1000): string[] {
    const rows = this.db
      .prepare(
        `SELECT url FROM urls
          WHERE content_kind = 'pdf'
            AND is_external = 0
            AND status_code >= 200 AND status_code < 300
            AND pdf_probe_status IS NULL
          LIMIT ?`,
      )
      .all(limit) as { url: string }[];
    return rows.map((r) => r.url).filter((u) => typeof u === 'string' && u.length > 0);
  }

  /**
   * Persist probed PDF metadata onto the PDF's own URL row. `status`:
   * 1 = metadata found, 0 = probed but nothing parseable, negative =
   * fetch/parse error. Metadata columns stay NULL unless a value was read.
   */
  setPdfMetadata(input: {
    url: string;
    title: string | null;
    author: string | null;
    pageCount: number | null;
    creationDate: string | null;
    producer: string | null;
    status: number;
  }): void {
    this.db
      .prepare(
        `UPDATE urls
            SET pdf_title = :title,
                pdf_author = :author,
                pdf_page_count = :page_count,
                pdf_creation_date = :creation_date,
                pdf_producer = :producer,
                pdf_probe_status = :status
          WHERE url = :url`,
      )
      .run({
        url: input.url,
        title: input.title,
        author: input.author,
        page_count: input.pageCount,
        creation_date: input.creationDate,
        producer: input.producer,
        status: input.status,
      });
  }

  /**
   * V2 Faz 16 #1 — Distinct `og:image` / `twitter:image` URLs that
   * haven't had their pixel dimensions probed yet. A single image is
   * usually shared across many pages (site-wide default OG card), so the
   * DISTINCT set is tiny relative to the URL count. "Unprobed" = the
   * matching width column is still NULL; a failed probe writes 0 so the
   * URL drops out of this set and isn't re-fetched on the next crawl.
   */
  unprobedSocialImageUrls(limit = 5_000): string[] {
    const rows = this.db
      .prepare(
        `SELECT DISTINCT src FROM (
           SELECT og_image AS src, og_image_width AS w FROM urls
            WHERE og_image IS NOT NULL AND og_image != ''
              AND content_kind = 'html'
              AND og_image_width IS NULL
           UNION
           SELECT twitter_image AS src, twitter_image_width AS w FROM urls
            WHERE twitter_image IS NOT NULL AND twitter_image != ''
              AND content_kind = 'html'
              AND twitter_image_width IS NULL
         )
         WHERE src LIKE 'http%'
         LIMIT ?`,
      )
      .all(limit) as { src: string }[];
    return rows.map((r) => r.src).filter((s) => typeof s === 'string' && s.length > 0);
  }

  /**
   * Stamp probed pixel dimensions onto every page that references this
   * image as its `og:image` and/or `twitter:image`. `width`/`height` of
   * 0 marks the image as probed-but-undecodable (fetch failed, unknown
   * format, truncated header) so it isn't re-probed next crawl. One image
   * → fan-out write across all referrers, mirroring `setManifestForReferrers`.
   */
  setSocialImageDimsForReferrers(input: {
    src: string;
    width: number;
    height: number;
  }): void {
    this.db
      .prepare(
        `UPDATE urls SET og_image_width = :w, og_image_height = :h
          WHERE og_image = :src AND og_image_width IS NULL`,
      )
      .run({ src: input.src, w: input.width, h: input.height });
    this.db
      .prepare(
        `UPDATE urls SET twitter_image_width = :w, twitter_image_height = :h
          WHERE twitter_image = :src AND twitter_image_width IS NULL`,
      )
      .run({ src: input.src, w: input.width, h: input.height });
  }

  /**
   * Look up the cached TLS cert info for a single URL — joins the URL's
   * host (parsed from the stored URL) against `host_certs`. Returns null
   * when no probe data exists (HTTP-only site, or probe disabled).
   */
  getHostCertForUrl(urlId: number): {
    host: string;
    validFrom: string | null;
    validTo: string | null;
    daysUntilExpiry: number | null;
    issuer: string | null;
    subject: string | null;
    signatureAlgorithm: string | null;
    protocol: string | null;
    chainLength: number | null;
    chainSubjects: string[] | null;
    probeStatus: number;
    probeError: string | null;
    probedAt: string | null;
  } | null {
    const row = this.db
      .prepare(
        `SELECT hc.host, hc.valid_from, hc.valid_to, hc.days_until_expiry,
                hc.issuer, hc.subject, hc.signature_algorithm, hc.protocol,
                hc.chain_length, hc.chain_subjects,
                hc.probe_status, hc.probe_error, hc.probed_at
           FROM urls u
           JOIN host_certs hc
             ON hc.host = LOWER(SUBSTR(u.url, 9, INSTR(SUBSTR(u.url, 9), '/') - 1))
          WHERE u.id = ?
            AND u.url LIKE 'https://%'`,
      )
      .get(urlId) as
      | {
          host: string;
          valid_from: string | null;
          valid_to: string | null;
          days_until_expiry: number | null;
          issuer: string | null;
          subject: string | null;
          signature_algorithm: string | null;
          protocol: string | null;
          chain_length: number | null;
          chain_subjects: string | null;
          probe_status: number;
          probe_error: string | null;
          probed_at: string | null;
        }
      | undefined;
    if (!row) return null;
    let chainSubjects: string[] | null = null;
    if (row.chain_subjects) {
      try {
        const parsed = JSON.parse(row.chain_subjects) as unknown;
        if (Array.isArray(parsed) && parsed.every((s) => typeof s === 'string')) {
          chainSubjects = parsed as string[];
        }
      } catch {
        /* leave null on parse failure */
      }
    }
    return {
      host: row.host,
      validFrom: row.valid_from,
      validTo: row.valid_to,
      daysUntilExpiry: row.days_until_expiry,
      issuer: row.issuer,
      subject: row.subject,
      signatureAlgorithm: row.signature_algorithm,
      protocol: row.protocol,
      chainLength: row.chain_length ?? null,
      chainSubjects,
      probeStatus: row.probe_status,
      probeError: row.probe_error,
      probedAt: row.probed_at,
    };
  }

  /**
   * Images that haven't been HEAD-probed yet — used by the post-crawl
   * image-size pass to discover oversize PNGs/JPEGs and broken image src
   * (4xx/5xx) without re-probing already-sized rows on subsequent crawls.
   * Covers BOTH internal and external images so the "Broken Image src"
   * issue fires on dead external/CDN images too; the "Large Image" issue
   * stays internal-only via its own `is_internal = 1` join filter.
   */
  /**
   * Images still waiting for the post-crawl size probe. srcset / `<picture>`
   * sizes are left out unless `includeVariants` — they are stored for the
   * Images tab but, like the crawl itself, only requested on demand.
   */
  unprobedImages(limit = 20_000, includeVariants = false): { id: number; src: string }[] {
    return this.db
      .prepare(
        `SELECT id, src FROM images
          WHERE probe_status IS NULL
            AND src LIKE 'http%'
            AND (? OR is_variant = 0)
          ORDER BY id
          LIMIT ?`,
      )
      .all(includeVariants ? 1 : 0, limit) as { id: number; src: string }[];
  }

  /**
   * Update an `images` row with the result of the HEAD probe. `byteSize`
   * is null when the server didn't return Content-Length, status records
   * the HTTP code (or 0 when the request errored entirely).
   */
  /**
   * Store a batch of post-crawl probe results in one transaction.
   *
   * The probe loops (image size, social image, TLS, manifest, PDF) run on
   * the main thread and used to call the per-row setters straight on its
   * own connection — the one place in a crawl that wrote around the
   * writer worker, and one autocommit transaction per row on top of
   * that. This is the entry point the writer exposes for them instead:
   * the crawler buffers results and ships a few hundred at a time, so a
   * probe phase costs one round-trip and one commit per batch rather
   * than per image, and the "one writer connection" rule holds end to
   * end. A batch is atomic; a failing row rolls the batch back and the
   * caller reports it, which the old per-row `catch {}` never did.
   */
  applyProbeWrites(writes: readonly ProbeWrite[]): void {
    if (writes.length === 0) return;
    this.runInTransaction(() => {
      for (const w of writes) {
        switch (w.method) {
          case 'setImageSize':
            this.setImageSize(...w.args);
            break;
          case 'setSocialImageDimsForReferrers':
            this.setSocialImageDimsForReferrers(...w.args);
            break;
          case 'setHostCert':
            this.setHostCert(...w.args);
            break;
          case 'setManifestForReferrers':
            this.setManifestForReferrers(...w.args);
            break;
          case 'setPdfMetadata':
            this.setPdfMetadata(...w.args);
            break;
          case 'setMobileParity':
            this.setMobileParity(...w.args);
            break;
        }
      }
    });
  }

  setImageSize(imageId: number, byteSize: number | null, status: number): void {
    this.db
      .prepare(
        `UPDATE images
            SET byte_size = ?,
                probe_status = ?,
                probed_at = CURRENT_TIMESTAMP
          WHERE id = ?`,
      )
      .run(byteSize, status, imageId);
  }

  /**
   * Top pages by total internal-image byte weight. Sums the HEAD-probe
   * `byte_size` for every internal image referenced from each page, so
   * a page reusing the same 500 KB hero plus 30 thumbnails surfaces as
   * "this is your image-heaviest URL". Pages with no probed images get
   * a 0 sum and are filtered out.
   */
  imageWeightPerPage(limit = 25): {
    url: string;
    imageBytes: number;
    imageCount: number;
  }[] {
    const rows = this.db
      .prepare(
        `SELECT u.url AS url,
                COALESCE(SUM(i.byte_size), 0) AS image_bytes,
                COUNT(i.id) AS image_count
           FROM urls u
           JOIN image_usages iu ON iu.from_url_id = u.id
           JOIN images i ON i.id = iu.image_id
          WHERE u.is_external = 0
            AND u.content_kind = 'html'
            AND i.byte_size IS NOT NULL
            AND i.is_internal = 1
          GROUP BY u.id
          HAVING image_bytes > 0
          ORDER BY image_bytes DESC
          LIMIT ?`,
      )
      .all(limit) as { url: string; image_bytes: number; image_count: number }[];
    return rows.map((r) => ({
      url: r.url,
      imageBytes: r.image_bytes,
      imageCount: r.image_count,
    }));
  }

  /**
   * Roll-up of `Server` response-header values across the crawl. Returns
   * one row per distinct value with a hit count, sorted descending.
   * Useful for stack auditing — surfaces "we have 92% nginx and 8%
   * Apache" or "an old IIS host slipped into our subdomain mix".
   */
  serverHeaderBreakdown(): { server: string; count: number }[] {
    return this.db
      .prepare(
        `SELECT server_header AS server, COUNT(*) AS count
           FROM urls
          WHERE is_external = 0
            AND server_header IS NOT NULL AND server_header != ''
          GROUP BY server_header
          ORDER BY count DESC`,
      )
      .all() as { server: string; count: number }[];
  }

  /**
   * Inlink histogram — bucket pages by how many internal links point at
   * them. Useful for understanding internal-link distribution: a healthy
   * site has a long tail (most pages are link-poor) but no orphans.
   * Buckets: 0, 1–4, 5–14, 15–49, 50–199, 200+ (matches Screaming Frog
   * defaults).
   */
  inlinksHistogram(): { label: string; count: number }[] {
    const buckets: { label: string; min: number; max: number }[] = [
      { label: '0 (orphan)', min: 0, max: 0 },
      { label: '1–4', min: 1, max: 4 },
      { label: '5–14', min: 5, max: 14 },
      { label: '15–49', min: 15, max: 49 },
      { label: '50–199', min: 50, max: 199 },
      { label: '200+', min: 200, max: Number.MAX_SAFE_INTEGER },
    ];
    return buckets.map((b) => ({
      label: b.label,
      count: (
        this.db
          .prepare(
            b.max === Number.MAX_SAFE_INTEGER
              ? `SELECT COUNT(*) AS c FROM urls
                 WHERE is_external = 0 AND content_kind = 'html' AND inlinks >= ?`
              : `SELECT COUNT(*) AS c FROM urls
                 WHERE is_external = 0 AND content_kind = 'html'
                   AND inlinks >= ? AND inlinks <= ?`,
          )
          .get(
            ...(b.max === Number.MAX_SAFE_INTEGER ? [b.min] : [b.min, b.max]),
          ) as { c: number }
      ).c,
    }));
  }

  /**
   * Word-count histogram — bucket pages by body word count. Lets the
   * user spot the content distribution (mostly thin? mostly long-form?
   * what's the median page length?). Buckets follow Screaming Frog's
   * defaults: 0–99 / 100–249 / 250–499 / 500–999 / 1000–2999 / 3000+.
   */
  wordCountHistogram(): { label: string; count: number }[] {
    const buckets: { label: string; min: number; max: number }[] = [
      { label: '0–99', min: 0, max: 99 },
      { label: '100–249', min: 100, max: 249 },
      { label: '250–499', min: 250, max: 499 },
      { label: '500–999', min: 500, max: 999 },
      { label: '1000–2999', min: 1000, max: 2999 },
      { label: '3000+', min: 3000, max: Number.MAX_SAFE_INTEGER },
    ];
    return buckets.map((b) => ({
      label: b.label,
      count: (
        this.db
          .prepare(
            b.max === Number.MAX_SAFE_INTEGER
              ? `SELECT COUNT(*) AS c FROM urls
                 WHERE is_external = 0 AND content_kind = 'html'
                   AND word_count IS NOT NULL AND word_count >= ?`
              : `SELECT COUNT(*) AS c FROM urls
                 WHERE is_external = 0 AND content_kind = 'html'
                   AND word_count IS NOT NULL
                   AND word_count >= ? AND word_count <= ?`,
          )
          .get(
            ...(b.max === Number.MAX_SAFE_INTEGER ? [b.min] : [b.min, b.max]),
          ) as { c: number }
      ).c,
    }));
  }

  /**
   * URL-length histogram across internal URLs of every kind. Buckets
   * follow the de-facto SEO advisory thresholds: ≤75 is "comfortable in
   * SERP snippets", 76–115 is "tolerable", 116+ slides past mobile-card
   * truncation; 200+ starts triggering RFC-7230 server limits on shared
   * hosting. The `> 2048` bucket aligns with Chrome's hard URL cap so
   * users can spot URLs that browsers would already truncate.
   */
  urlLengthHistogram(): { label: string; count: number }[] {
    const buckets: { label: string; min: number; max: number }[] = [
      { label: '≤ 75', min: 0, max: 75 },
      { label: '76–115', min: 76, max: 115 },
      { label: '116–200', min: 116, max: 200 },
      { label: '201–500', min: 201, max: 500 },
      { label: '501–2048', min: 501, max: 2048 },
      { label: '> 2048', min: 2049, max: Number.MAX_SAFE_INTEGER },
    ];
    return buckets.map((b) => ({
      label: b.label,
      count: (
        this.db
          .prepare(
            b.max === Number.MAX_SAFE_INTEGER
              ? `SELECT COUNT(*) AS c FROM urls
                 WHERE is_external = 0 AND LENGTH(url) >= ?`
              : `SELECT COUNT(*) AS c FROM urls
                 WHERE is_external = 0 AND LENGTH(url) >= ? AND LENGTH(url) <= ?`,
          )
          .get(
            ...(b.max === Number.MAX_SAFE_INTEGER ? [b.min] : [b.min, b.max]),
          ) as { c: number }
      ).c,
    }));
  }

  /**
   * Average word count per top-level directory. Uses the same client-side
   * URL parsing strategy as `getPagesPerDirectory` (no SQL substring
   * acrobatics) — for 100K URLs this stays well under 100 ms. Returns
   * directories sorted by average word count descending so the user can
   * spot which sections of the site carry deep content vs which are
   * thin-content stubs that hurt rankings.
   */
  wordCountPerDirectory(
    opts: { depth?: number; limit?: number } = {},
  ): { directory: string; avgWordCount: number; pageCount: number }[] {
    const targetDepth = Math.max(1, Math.min(10, opts.depth ?? 1));
    const limit = Math.max(1, Math.min(2000, opts.limit ?? 500));
    const rows = this.db
      .prepare(
        `SELECT url, word_count FROM urls
          WHERE is_external = 0 AND content_kind = 'html'
            AND status_code BETWEEN 200 AND 299
            AND word_count IS NOT NULL`,
      )
      .all() as { url: string; word_count: number }[];
    const acc = new Map<string, { sum: number; n: number }>();
    for (const r of rows) {
      try {
        const u = new URL(r.url);
        const segments = u.pathname.split('/').filter((s) => s.length > 0);
        const taken = segments.slice(0, targetDepth);
        const dir = taken.length > 0 ? '/' + taken.join('/') : '/';
        const cur = acc.get(dir);
        if (cur) {
          cur.sum += r.word_count;
          cur.n += 1;
        } else {
          acc.set(dir, { sum: r.word_count, n: 1 });
        }
      } catch {
        // skip unparseable URL
      }
    }
    return [...acc.entries()]
      .map(([directory, v]) => ({
        directory,
        avgWordCount: v.n > 0 ? Math.round(v.sum / v.n) : 0,
        pageCount: v.n,
      }))
      .sort(
        (a, b) =>
          b.avgWordCount - a.avgWordCount || a.directory.localeCompare(b.directory),
      )
      .slice(0, limit);
  }

  /**
   * Concatenated SEO text for the Top Words report — title, meta
   * description, and H1 joined with spaces, one row per indexable HTML
   * page. Body text is intentionally NOT included: at 100K URLs the
   * `url_sources.body` aggregate would be hundreds of MB and the SEO
   * signal is well concentrated in the title-meta-h1 trio anyway.
   *
   * Streams rather than returning an array. `aggregateTopWords` only ever
   * iterates it, and the previous version ran `.all()` over the whole
   * matching table and then built a SECOND full-size `string[]` while the
   * rows were still live — two complete copies of the corpus on the main
   * thread (this handler doesn't use the reader pool). Yielding keeps one
   * row alive at a time and leaves the counting cost unchanged.
   */
  *seoTextCorpus(): IterableIterator<string> {
    const rows = this.db
      .prepare(
        `SELECT title, meta_description, h1
           FROM urls
          WHERE is_external = 0
            AND content_kind = 'html'
            AND status_code BETWEEN 200 AND 299
            AND indexability = 'indexable'`,
      )
      .iterate() as Iterable<{
      title: string | null;
      meta_description: string | null;
      h1: string | null;
    }>;
    for (const r of rows) {
      const parts: string[] = [];
      if (r.title) parts.push(r.title);
      if (r.meta_description) parts.push(r.meta_description);
      if (r.h1) parts.push(r.h1);
      if (parts.length > 0) yield parts.join(' ');
    }
  }

  /**
   * URLs declared in the sitemap but never reached during the crawl —
   * the canonical "orphan" definition. Surfaces sitemap URLs that the
   * spider couldn't link-follow to (because no internal page linked to
   * them, or they were filtered out by include/exclude / scope rules).
   * Each row carries its `<lastmod>` and the source sitemap URL so the
   * SEO can decide whether the entry is stale or genuinely orphaned.
   */
  sitemapOrphans(
    limit = 1000,
  ): { url: string; lastmod: string | null; sourceSitemap: string | null }[] {
    const cap = Math.max(1, Math.min(10_000, limit));
    return this.db
      .prepare(
        `SELECT s.url AS url, s.lastmod AS lastmod, s.source_sitemap AS sourceSitemap
           FROM sitemap_urls s
          WHERE NOT EXISTS (SELECT 1 FROM urls u WHERE u.url = s.url)
          ORDER BY s.lastmod IS NULL, s.lastmod DESC, s.url
          LIMIT ?`,
      )
      .all(cap) as {
      url: string;
      lastmod: string | null;
      sourceSitemap: string | null;
    }[];
  }

  /**
   * Cross-source orphan URLs — pages that appear in any external truth
   * source (XML sitemap, Search Console, Analytics 4 or Yandex Metrica)
   * but are *not*
   * in the crawled `urls` table, or are stubs with no fetched status.
   * Each row carries which sources mentioned the URL so the user can
   * triage why it was missed (sitemap-only = drop or fix internal
   * linking; GSC + GA4 = real but unreachable from the crawl seed).
   */
  orphanPagesCrossSource(
    limit = 1000,
    gscAccountId = '',
    ga4AccountId = '',
    metricaCounterId = '',
  ): {
    url: string;
    sources: string[];
    gscClicks: number | null;
    gscImpressions: number | null;
    ga4Sessions: number | null;
    metricaPageviews: number | null;
    metricaVisits: number | null;
    lastmod: string | null;
  }[] {
    const cap = Math.max(1, Math.min(10_000, limit));
    // Every GSC / GA4 reference is pinned to one account id, which is what
    // keeps these joins 1:1: `(url, account_id)` is the primary key of both
    // snapshot tables, so without the account predicate a URL reported by
    // two linked accounts would fan out into duplicated rows. The sitemap
    // join is 1:1 on its own (url is UNIQUE there). Metrica is pinned to one
    // counter the same way. Ordered by traffic (GSC clicks + sessions)
    // descending so the highest-value orphans — real pages users reach that
    // the crawl can't — float to the top. GA4 sessions and Metrica visits
    // measure the same thing on sites with both, so the larger one counts;
    // Metrica pageviews break ties for pages that are viewed but never land.
    //
    // A Metrica counter also reports pages on other hosts that carry it
    // (syndication like dzen.ru, translate proxies, staging). Those are not
    // pages the crawl could have found, so Metrica only contributes URLs on
    // hosts the crawl has internal pages on.
    const hostOf = (col: string): string => {
      const rest = `substr(${col}, instr(${col}, '://') + 3)`;
      return `CASE WHEN instr(${rest}, '/') > 0 THEN substr(${rest}, 1, instr(${rest}, '/') - 1) ELSE ${rest} END`;
    };
    const rows = this.db
      .prepare(
        `WITH crawl_hosts AS (
           SELECT DISTINCT ${hostOf('url')} AS host FROM urls WHERE is_external = 0
         ),
         src AS (
           SELECT url, 'sitemap' AS source FROM sitemap_urls
           UNION ALL
           SELECT url, 'gsc' AS source FROM gsc_results WHERE account_id = ?
           UNION ALL
           SELECT url, 'ga4' AS source FROM ga4_results WHERE account_id = ?
           UNION ALL
           SELECT url, 'metrica' AS source FROM metrica_results
            WHERE account_id = ? AND ${hostOf('url')} IN (SELECT host FROM crawl_hosts)
         )
         SELECT s.url AS url,
                GROUP_CONCAT(DISTINCT s.source) AS sources,
                g.clicks AS gscClicks,
                g.impressions AS gscImpressions,
                a.sessions AS ga4Sessions,
                m.pageviews AS metricaPageviews,
                m.visits AS metricaVisits,
                sm.lastmod AS lastmod
           FROM src s
           LEFT JOIN urls u ON u.url = s.url
           LEFT JOIN gsc_results g ON g.url = s.url AND g.account_id = ?
           LEFT JOIN ga4_results a ON a.url = s.url AND a.account_id = ?
           LEFT JOIN metrica_results m ON m.url = s.url AND m.account_id = ?
           LEFT JOIN sitemap_urls sm ON sm.url = s.url
          WHERE u.url IS NULL OR u.status_code IS NULL
          GROUP BY s.url
          ORDER BY (COALESCE(g.clicks, 0) + MAX(COALESCE(a.sessions, 0), COALESCE(m.visits, 0))) DESC,
                   COALESCE(m.pageviews, 0) DESC, s.url
          LIMIT ?`,
      )
      .all(
        gscAccountId,
        ga4AccountId,
        metricaCounterId,
        gscAccountId,
        ga4AccountId,
        metricaCounterId,
        cap,
      ) as {
      url: string;
      sources: string;
      gscClicks: number | null;
      gscImpressions: number | null;
      ga4Sessions: number | null;
      metricaPageviews: number | null;
      metricaVisits: number | null;
      lastmod: string | null;
    }[];
    return rows.map((r) => ({
      url: r.url,
      sources: r.sources ? r.sources.split(',').sort() : [],
      gscClicks: r.gscClicks ?? null,
      gscImpressions: r.gscImpressions ?? null,
      ga4Sessions: r.ga4Sessions ?? null,
      metricaPageviews: r.metricaPageviews ?? null,
      metricaVisits: r.metricaVisits ?? null,
      lastmod: r.lastmod ?? null,
    }));
  }

  /**
   * Per-position counts across all internal links — drives the Link
   * Position report. Uses the `link_position` column populated by the
   * HTML parser (navigation/header/content/sidebar/footer/aside, with
   * everything else falling back to `content`).
   */
  linkPositionBreakdown(): { position: string; count: number }[] {
    const rows = this.db
      .prepare(
        `SELECT COALESCE(link_position, 'content') AS position, COUNT(*) AS count
           FROM links
          WHERE is_internal = 1
          GROUP BY position
          ORDER BY count DESC`,
      )
      .all() as { position: string; count: number }[];
    return rows;
  }

  /**
   * Roll-up of analytics tracker coverage across the crawl. Walks every
   * row's `analytics_trackers` JSON column once, counts page hits + unique
   * IDs per tracker name, and returns sorted by page count desc. Only
   * indexable HTML pages contribute so non-200 / noindex don't skew the
   * "what % of the site has GA4 installed" picture.
   */
  analyticsCoverage(): {
    name: string;
    pageCount: number;
    distinctIds: number;
    sampleIds: string[];
  }[] {
    const rows = this.db
      .prepare(
        `SELECT analytics_trackers FROM urls
          WHERE is_external = 0
            AND content_kind = 'html'
            AND status_code BETWEEN 200 AND 299
            AND indexability = 'indexable'
            AND analytics_trackers IS NOT NULL
            AND analytics_trackers != ''
            AND analytics_trackers != '[]'`,
      )
      .all() as { analytics_trackers: string }[];

    const byName = new Map<
      string,
      { pageCount: number; ids: Set<string> }
    >();
    for (const r of rows) {
      let parsed: { name?: unknown; id?: unknown }[];
      try {
        const v = JSON.parse(r.analytics_trackers) as unknown;
        if (!Array.isArray(v)) continue;
        parsed = v as { name?: unknown; id?: unknown }[];
      } catch {
        continue;
      }
      const seen = new Set<string>();
      for (const t of parsed) {
        if (!t || typeof t.name !== 'string' || !t.name) continue;
        if (seen.has(t.name)) continue;
        seen.add(t.name);
        let entry = byName.get(t.name);
        if (!entry) {
          entry = { pageCount: 0, ids: new Set<string>() };
          byName.set(t.name, entry);
        }
        entry.pageCount++;
        if (typeof t.id === 'string' && t.id) entry.ids.add(t.id);
      }
    }

    return [...byName.entries()]
      .map(([name, entry]) => ({
        name,
        pageCount: entry.pageCount,
        distinctIds: entry.ids.size,
        sampleIds: [...entry.ids].slice(0, 5),
      }))
      .sort((a, b) => b.pageCount - a.pageCount || a.name.localeCompare(b.name));
  }

  /**
   * Internal-image entries linked to a single page URL. Used by the
   * image sitemap variant — Google's `image:image` extension allows up
   * to 1000 entries per `<url>` entry.
   */
  imagesForUrl(urlId: number, limit = 1000): { src: string; alt: string | null }[] {
    return this.db
      .prepare(
        `SELECT i.src, COALESCE(iu.alt, i.alt) AS alt
           FROM image_usages iu
           JOIN images i ON i.id = iu.image_id
          WHERE iu.from_url_id = ? AND i.is_internal = 1
          ORDER BY i.id
          LIMIT ?`,
      )
      .all(urlId, limit) as { src: string; alt: string | null }[];
  }

  /**
   * Full-detail image rows for a page — drives the Detail Panel "Images"
   * sub-tab. Includes both internal and external images, with width/height
   * + per-page alt (which may differ from the canonical row in `images`
   * when the same image is reused with different alt text).
   */
  pageImagesDetailed(
    urlId: number,
    limit = 5000,
  ): {
    src: string;
    alt: string | null;
    width: number | null;
    height: number | null;
    isInternal: boolean;
    byteSize: number | null;
  }[] {
    const rows = this.db
      .prepare(
        `SELECT i.src, COALESCE(iu.alt, i.alt) AS alt, i.width, i.height, i.is_internal, i.byte_size
           FROM image_usages iu
           JOIN images i ON i.id = iu.image_id
          WHERE iu.from_url_id = ?
          ORDER BY i.is_internal DESC, i.id
          LIMIT ?`,
      )
      .all(urlId, limit) as {
      src: string;
      alt: string | null;
      width: number | null;
      height: number | null;
      is_internal: number;
      byte_size: number | null;
    }[];
    return rows.map((r) => ({
      src: r.src,
      alt: r.alt,
      width: r.width,
      height: r.height,
      isInternal: r.is_internal === 1,
      byteSize: r.byte_size,
    }));
  }

  /**
   * Sitemap index iteration — same set as `iterateIndexableUrls` but
   * additionally surfaces the `hreflangs` JSON so the hreflang sitemap
   * variant can emit `<xhtml:link>` siblings. Identical filter / sort.
   */
  *iterateIndexableUrlsWithHreflang(): IterableIterator<CrawlUrlRow> {
    yield* this.iterateIndexableUrls();
  }

  private rowFromDb = (r: UrlRowDb): CrawlUrlRow => ({
    id: r.id,
    url: r.url,
    contentKind: r.content_kind,
    statusCode: r.status_code,
    statusText: r.status_text,
    indexability: r.indexability,
    indexabilityReason: r.indexability_reason,
    title: r.title,
    titleLength: r.title_length,
    metaDescription: r.meta_description,
    metaDescriptionLength: r.meta_description_length,
    h1: r.h1,
    h1Length: r.h1_length,
    h1Count: r.h1_count,
    h2Count: r.h2_count,
    h3Count: r.h3_count,
    h4Count: r.h4_count,
    h5Count: r.h5_count,
    h6Count: r.h6_count,
    wordCount: r.word_count,
    canonical: r.canonical,
    canonicalResolved: r.canonical_resolved,
    canonicalCount: r.canonical_count,
    canonicalDistinctCount: r.canonical_distinct_count,
    canonicalCrossDomain: r.canonical_cross_domain === 1,
    canonicalHttp: r.canonical_http,
    metaRobots: r.meta_robots,
    xRobotsTag: r.x_robots_tag,
    contentType: r.content_type,
    contentLength: r.content_length,
    responseTimeMs: r.response_time_ms,
    depth: r.depth,
    inlinks: r.inlinks,
    outlinks: r.outlinks,
    linkScore: r.link_score,
    imagesCount: r.images_count,
    imagesMissingAlt: r.images_missing_alt,
    redirectTarget: r.redirect_target,
    lang: r.lang,
    viewport: r.viewport,
    ogTitle: r.og_title,
    ogDescription: r.og_description,
    ogImage: r.og_image,
    twitterCard: r.twitter_card,
    twitterTitle: r.twitter_title,
    twitterDescription: r.twitter_description,
    twitterImage: r.twitter_image,
    ogImageWidth: r.og_image_width ?? null,
    ogImageHeight: r.og_image_height ?? null,
    twitterImageWidth: r.twitter_image_width ?? null,
    twitterImageHeight: r.twitter_image_height ?? null,
    metaKeywords: r.meta_keywords,
    metaAuthor: r.meta_author,
    metaGenerator: r.meta_generator,
    themeColor: r.theme_color,
    hsts: r.hsts,
    xFrameOptions: r.x_frame_options,
    xContentTypeOptions: r.x_content_type_options,
    contentEncoding: r.content_encoding,
    schemaTypes: r.schema_types,
    schemaBlockCount: r.schema_block_count,
    schemaInvalidCount: r.schema_invalid_count,
    paginationNext: r.pagination_next,
    paginationPrev: r.pagination_prev,
    paginationSequenceBreak: (r as unknown as { pagination_sequence_break?: number }).pagination_sequence_break === 1,
    hreflangs: r.hreflangs,
    hreflangCount: r.hreflang_count,
    videos: r.videos ?? null,
    amphtml: r.amphtml,
    mobileAlternate: r.mobile_alternate ?? null,
    httpCharset: r.http_charset ?? null,
    metaCharset: r.meta_charset ?? null,
    canonicalOutsideHead: r.canonical_outside_head ?? 0,
    hreflangOutsideHead: r.hreflang_outside_head ?? 0,
    markColor: isUrlMarkColor(r.mark_color) ? r.mark_color : null,
    note: r.note ?? null,
    contentLang: r.content_lang ?? null,
    langMismatch: (r.lang_mismatch ?? 0) === 1,
    soft404: r.soft_404 ?? 0,
    jsNoindex: r.js_noindex ?? 0,
    jsTitleChanged: r.js_title_changed ?? 0,
    jsTitle: r.js_title ?? null,
    nearDupSimilarity: r.near_dup_similarity ?? null,
    ampPage: r.amp_page === 1,
    ampValidationErrors: r.amp_validation_errors,
    boilerplateCoverage: r.boilerplate_coverage,
    a11yLowContrast: r.a11y_low_contrast ?? null,
    a11yFocusSuppressed: r.a11y_focus_suppressed ?? null,
    a11ySmallFont: r.a11y_small_font ?? null,
    a11yTapTargetsSmall: r.a11y_tap_targets_small ?? null,
    budgetStatus: r.budget_status ?? null,
    favicon: r.favicon,
    mixedContentCount: r.mixed_content_count,
    mixedContentActive: r.mixed_content_active ?? 0,
    mixedContentPassive: r.mixed_content_passive ?? 0,
    hreflangInvalidCount: r.hreflang_invalid_count,
    hreflangSelfRefMissing: r.hreflang_self_ref_missing === 1,
    hreflangReciprocityMissing: r.hreflang_reciprocity_missing,
    hreflangUnlinked: r.hreflang_unlinked ?? 0,
    hreflangSelfOnly: (r.hreflang_self_only ?? 0) === 1,
    hreflangLangMismatch: (r.hreflang_lang_mismatch ?? 0) === 1,
    mobileParity: r.mobile_parity ?? null,
    mobileParityDiff: r.mobile_parity_diff ?? 0,
    mobileOverflowPx: (r.mobile_usable ?? -1) >= 0 ? (r.mobile_overflow_px ?? 0) : null,
    hreflangTargetIssues: r.hreflang_target_issues,
    redirectChainLength: r.redirect_chain_length,
    redirectFinalUrl: r.redirect_final_url,
    redirectLoop: r.redirect_loop === 1,
    canonicalChainLength: r.canonical_chain_length ?? 0,
    canonicalFinalUrl: r.canonical_final_url ?? null,
    folderDepth: r.folder_depth,
    queryParamCount: r.query_param_count,
    csp: r.csp,
    referrerPolicy: r.referrer_policy,
    permissionsPolicy: r.permissions_policy,
    customSearchHits: r.custom_search_hits,
    metaRefresh: r.meta_refresh,
    metaRefreshUrl: r.meta_refresh_url,
    jsRedirectUrl: r.js_redirect_url ?? null,
    charset: r.charset,
    extractionResults: r.extraction_results,
    simhash: r.simhash,
    contentHash: r.content_hash,
    clusterId: r.cluster_id,
    clusterSize: r.cluster_size,
    titleCount: r.title_count ?? 0,
    imagesEmptyAlt: r.images_empty_alt ?? 0,
    emptyAnchorCount: r.empty_anchor_count ?? 0,
    emptyHrefCount: r.empty_href_count ?? 0,
    appleTouchIcon: r.apple_touch_icon ?? null,
    manifestUrl: r.manifest_url ?? null,
    feedUrl: r.feed_url ?? null,
    microdataCount: r.microdata_count ?? 0,
    rdfaCount: r.rdfa_count ?? 0,
    insecureFormActionCount: r.insecure_form_action_count ?? 0,
    missingSriCount: r.missing_sri_count ?? 0,
    titlePixelWidth: r.title_pixel_width ?? 0,
    metaPixelWidth: r.meta_pixel_width ?? 0,
    ttfbMs: r.ttfb_ms ?? null,
    cookiesCount: r.cookies_count ?? 0,
    cookiesInsecure: r.cookies_insecure ?? 0,
    cookiesNoHttpOnly: r.cookies_no_httponly ?? 0,
    cookiesNoSameSite: r.cookies_no_samesite ?? 0,
    httpProtocol: r.http_protocol ?? null,
    queryStringLength: r.query_string_length ?? 0,
    renderBlockingCount: r.render_blocking_count ?? 0,
    keepAlive: r.keep_alive === 1,
    analyticsTrackers: r.analytics_trackers ?? null,
    formInputCount: r.form_input_count ?? 0,
    formInputUnlabeled: r.form_input_unlabeled ?? 0,
    imagesLazy: r.images_lazy ?? 0,
    headings: r.headings ?? null,
    serverHeader: r.server_header ?? null,
    jsOnlyLinksCount: r.js_only_links_count ?? 0,
    textCodeRatio: r.text_code_ratio ?? null,
    fleschReadingEase: r.flesch_reading_ease ?? null,
    fleschKincaidGrade: r.flesch_kincaid_grade ?? null,
    gunningFogIndex: r.gunning_fog_index ?? null,
    sentenceCount: r.sentence_count ?? 0,
    complexWordCount: r.complex_word_count ?? 0,
    corsAllowOrigin: r.cors_allow_origin ?? null,
    corsAllowCredentials: r.cors_allow_credentials ?? -1,
    corsAllowMethods: r.cors_allow_methods ?? null,
    corsAllowHeaders: r.cors_allow_headers ?? null,
    imagesResponsive: r.images_responsive ?? 0,
    pictureCount: r.picture_count ?? 0,
    urlMalformed: r.url_malformed ?? 0,
    urlTrap: r.url_trap ?? null,
    ogType: r.og_type ?? null,
    ogUrl: r.og_url ?? null,
    ogSiteName: r.og_site_name ?? null,
    ogLocale: r.og_locale ?? null,
    androidIcon: r.android_icon ?? null,
    manifestJson: r.manifest_json ?? null,
    manifestThemeColor: r.manifest_theme_color ?? null,
    manifestShortName: r.manifest_short_name ?? null,
    manifestDisplay: r.manifest_display ?? null,
    manifestScope: r.manifest_scope ?? null,
    manifestIconCount: r.manifest_icon_count ?? 0,
    pdfTitle: r.pdf_title ?? null,
    pdfAuthor: r.pdf_author ?? null,
    pdfPageCount: r.pdf_page_count ?? null,
    pdfCreationDate: r.pdf_creation_date ?? null,
    pdfProducer: r.pdf_producer ?? null,
    landmarkMain: r.landmark_main ?? 0,
    skipLinkPresent: r.skip_link_present ?? 0,
    ariaInvalidRoles: r.aria_invalid_roles ?? 0,
    schemaDuplicateIds: r.schema_duplicate_ids ?? 0,
    schemaUnknownTypes: r.schema_unknown_types ?? 0,
    schemaMissingRequired: r.schema_missing_required ?? 0,
    schemaMissingRecommended: r.schema_missing_recommended ?? 0,
    schemaFindings: r.schema_findings ?? null,
    headingOrderViolations: r.heading_order_violations ?? 0,
    subresourceRequestCount: r.subresource_request_count ?? 0,
    changed: r.changed === 1,
    crawledAt: r.crawled_at,
  });

  private toSnake(s: string): string {
    return s.replace(/([A-Z])/g, '_$1').toLowerCase();
  }
}

function toSnakeCase(s: string): string {
  return s.replace(/([A-Z])/g, '_$1').toLowerCase();
}

/**
 * Map a `CrawlUrlRow` key to the `urls` column to ORDER BY. `allowed` is
 * the table's real column set (see `urlSortColumns`), which is what makes
 * this safe to interpolate into SQL.
 *
 * This used to check a hand-kept list of 18 names. Every one of the
 * ~60 grid columns is clickable, so a header outside that list — Size
 * (Bytes) among them — flipped its arrow and silently sorted by id.
 * Anything not backed by a column still falls back to id, but now that
 * means a genuinely virtual key, not a forgotten one.
 */
function validSortColumn(sortBy: string | undefined, allowed: ReadonlySet<string>): string {
  if (!sortBy) return 'id';
  const snake = toSnakeCase(sortBy);
  return allowed.has(snake) ? snake : 'id';
}

/**
 * Parse a paginated URL into a `(template, ordinal)` pair so the
 * pagination-sequence pass can group same-pattern pages and detect
 * missing numbers. Returns null when no recognised page-number token
 * is found — those URLs are dropped from the analysis (we'd produce
 * false positives if we tried to invent ordinals from arbitrary path
 * components).
 *
 * Priority order matters: query params first because they're
 * unambiguous; then `/page/N` because it's the most common SEO-safe
 * pagination scheme; then trailing `/N` (≥ 2) because page-1 URLs
 * conventionally omit the number, so a `/products/cars` is page 1 of
 * `/products/cars/2`. Lower-bound 2 prevents false positives on
 * `/foo/1` (which often means "category 1", not "page 1").
 */
function parsePaginationOrdinal(
  rawUrl: string,
): { template: string; ordinal: number } | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  // Pattern A — `?page=N` (and common synonyms).
  for (const key of ['page', 'p', 'pg']) {
    const v = url.searchParams.get(key);
    if (v && /^\d+$/.test(v)) {
      const n = Number.parseInt(v, 10);
      if (n >= 1) {
        const params = new URLSearchParams(url.search);
        params.delete(key);
        const cleanQuery = params.toString();
        const template = `${url.origin}${url.pathname}?${key}=*${cleanQuery ? `&${cleanQuery}` : ''}`;
        return { template, ordinal: n };
      }
    }
  }
  // Pattern B — `/page/N` or `/page/N/`.
  const pageSegMatch = url.pathname.match(/(\/page\/)(\d+)(\/?)$/i);
  if (pageSegMatch) {
    const n = Number.parseInt(pageSegMatch[2]!, 10);
    if (n >= 1) {
      const stripped = url.pathname.replace(/\/page\/\d+\/?$/i, '');
      const template = `${url.origin}${stripped}/page/*${pageSegMatch[3]}${url.search}`;
      return { template, ordinal: n };
    }
  }
  // Pattern C — trailing `/N`, only N ≥ 2 (page 1 omits the number).
  const trailingMatch = url.pathname.match(/^(.+\/)(\d+)\/?$/);
  if (trailingMatch) {
    const n = Number.parseInt(trailingMatch[2]!, 10);
    if (n >= 2) {
      const template = `${url.origin}${trailingMatch[1]}*${url.search}`;
      return { template, ordinal: n };
    }
  }
  return null;
}

/**
 * Issue-key → SQL WHERE clause definitions for the materialised
 * `urls_issues` table (see `ProjectDb.recomputeUrlsIssues`). Listed
 * here are the counters whose live evaluation hits O(n²) SQLite paths
 * (host-extraction substring math, self-joins on the `urls` table) —
 * letting them run inline on every 3-second sidebar tick was the
 * single biggest source of UI kasma on crawls > 1000 URLs.
 *
 * One pass per definition runs after the crawl finishes (and on a
 * 30-second timer while the crawl is still active). Each pass is a
 * single INSERT … SELECT, so total CPU on a 100k-URL crawl is well
 * under a second.
 *
 * Adding a new heavy issue: append a `[key, where]` tuple here AND
 * map the `OverviewCounts.issues.<field>` to `issueCount('<key>')` in
 * `getOverviewCounts`. The materialised table picks it up on the next
 * recompute with no further plumbing.
 */
/** Lowercased host of a URL column: `https://Ex.com/a?b` → `ex.com`. */
function urlHostSql(col: string): string {
  return `LOWER(
    SUBSTR(
      ${col},
      INSTR(${col}, '://') + 3,
      CASE
        WHEN INSTR(SUBSTR(${col}, INSTR(${col}, '://') + 3), '/') > 0
          THEN INSTR(SUBSTR(${col}, INSTR(${col}, '://') + 3), '/') - 1
        ELSE LENGTH(${col})
      END
    )
  )`;
}

/** Post-normalisation form of a URL column — query string stripped,
 *  lowercased, trailing slash trimmed — the identity two "duplicate
 *  URL" rows share. */
/**
 * The key two URLs are compared on for the Duplicate URL check. Honours
 * Settings → Duplicates → "Normalise URLs before duplicate-URL check"
 * (`dedupePreNormalize`, mirrored into `project_meta` by the desktop):
 * on (default) compares the lower-cased, query-stripped, slash-trimmed
 * form; off compares the stored URL byte-for-byte. The uncorrelated
 * scalar subquery is evaluated once per statement, not per row.
 */
function urlDedupeKeySql(col: string): string {
  return `CASE WHEN (SELECT value FROM project_meta WHERE key = '${DEDUPE_PRE_NORMALIZE_META_KEY}') = '0'
               THEN ${col} ELSE ${urlPostNormSql(col)} END`;
}

function urlPostNormSql(col: string): string {
  return `RTRIM(
    LOWER(
      CASE
        WHEN INSTR(${col}, '?') > 0 THEN SUBSTR(${col}, 1, INSTR(${col}, '?') - 1)
        ELSE ${col}
      END
    ),
    '/'
  )`;
}

/** A JS string as a single-quoted SQL literal. */
function sqlString(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

/** Rows per write transaction in the yielding issue recompute. */
const ISSUE_WRITE_BATCH = 2_000;

/**
 * Bumped whenever EXPENSIVE_ISSUE_DEFINITIONS gains, loses or changes a
 * key. A materialise pass stamps it into `project_meta`; a project opened
 * with an older stamp (or none) has an `urls_issues` table that predates
 * some of the counters reading it, so the host schedules one background
 * pass (`issueMaterialisationStale`) instead of showing 0 for those
 * checks until the next crawl.
 */
export const ISSUE_MATERIALISATION_VERSION = '5';
const ISSUE_VERSION_META_KEY = 'urlsIssuesVersion';

/**
 * External URL whose probe failed: an HTTP error status, or a network
 * failure, which is stored with a NULL status and the `formatFetchError`
 * chain as status_text. Only real network error codes and the timeout /
 * abort text count, so local request errors, SSRF-guard skips, robots
 * blocks and unprobed stubs do not. 401/403/407/429/999 are excluded: an
 * origin that answers auth walls, bot blocks or rate limits is alive
 * (999 is LinkedIn's bot block).
 */
const EXTERNAL_PROBE_FAILED_SQL = `((status_code >= 400 AND status_code NOT IN (401, 403, 407, 429, 999))
  OR (status_code IS NULL AND (${[
    'ENOTFOUND',
    'EAI_AGAIN',
    'ECONNREFUSED',
    'ECONNRESET',
    'ETIMEDOUT',
    'EHOSTUNREACH',
    'ENETUNREACH',
    'UND_ERR_CONNECT_TIMEOUT',
    'UND_ERR_HEADERS_TIMEOUT',
    'aborted',
  ]
    .map((code) => `status_text LIKE '%${code}%'`)
    .join(' OR ')})))`;

export const EXPENSIVE_ISSUE_DEFINITIONS: ReadonlyArray<readonly [string, string]> = [
  [
    'issues:dead-external-domain',
    // Set-based on purpose. Every sub-select here is uncorrelated, so
    // SQLite materialises each once and probes it through an ephemeral
    // index — one pass over `links` and one over the external rows. The
    // previous correlated `EXISTS (… JOIN …)` re-ran the host grouping
    // per page and scaled with pages × outlinks.
    // Only links whose own target failed are flagged; a link to a URL
    // that answered on a mostly-dead host is not.
    `is_external = 0 AND content_kind = 'html'
     AND id IN (
       SELECT l.from_url_id
         FROM links l
        WHERE l.is_internal = 0
          AND l.to_url IN (
            SELECT url
              FROM urls
             WHERE is_external = 1
               AND ${EXTERNAL_PROBE_FAILED_SQL}
               AND ${urlHostSql('url')} IN (
                 SELECT host_grouped FROM (
                   SELECT
                     ${urlHostSql('url')} AS host_grouped,
                     COUNT(*) AS total,
                     SUM(CASE WHEN ${EXTERNAL_PROBE_FAILED_SQL} THEN 1 ELSE 0 END) AS errors
                   FROM urls
                   WHERE is_external = 1
                     AND (status_code IS NOT NULL OR ${EXTERNAL_PROBE_FAILED_SQL})
                   GROUP BY host_grouped
                   HAVING total >= 3 AND CAST(errors AS REAL) / total >= 0.8
                 )
               )
          )
     )`,
  ],
  [
    'issues:duplicate-url-post-norm',
    // "Another page normalises to the same URL" as a GROUP BY over the
    // normalised form, probed once per row. The self-join it replaces
    // compared computed strings, which no index can serve: a full scan
    // of `urls` for every row — 20k pages took ~150 s and froze the app
    // for that long on every mid-crawl recompute; this form takes ~20 ms.
    `is_external = 0 AND content_kind = 'html'
     AND ${urlDedupeKeySql('url')} IN (
       SELECT norm_url FROM (
         SELECT ${urlDedupeKeySql('url')} AS norm_url
           FROM urls
          WHERE is_external = 0 AND content_kind = 'html'
          GROUP BY norm_url
         HAVING COUNT(*) > 1
       )
     )`,
  ],
  // ── Link- and image-correlated checks ──────────────────────────────
  // Every clause below is set-based: one `id IN (SELECT from_url_id …)`
  // over `links` / `image_usages`, evaluated once per definition. The
  // correlated `EXISTS (… WHERE l.from_url_id = urls.id …)` forms they
  // replace re-scanned each page's outlinks inside the sidebar's combined
  // aggregate — with 62k pages and millions of stored links that single
  // aggregate ran past the 60 s reader budget on every tick.
  [
    'issues:anchor-text-too-long',
    // The column counts every <a> on the page (the link graph keeps one
    // record per target); the links sub-select keeps projects crawled
    // before the column existed flagged until their next crawl.
    `is_external = 0 AND content_kind = 'html'
     AND (
       anchor_too_long_count > 0
       OR id IN (
         SELECT from_url_id FROM links
          WHERE anchor IS NOT NULL AND LENGTH(anchor) > 100
       )
     )`,
  ],
  [
    'issues:anchor-text-generic',
    // Same column + legacy fallback split as anchor-text-too-long.
    `is_external = 0 AND content_kind = 'html'
     AND (
       generic_anchor_count > 0
       OR id IN (
         SELECT from_url_id FROM links
          WHERE anchor IS NOT NULL
            AND LOWER(TRIM(anchor)) IN (${GENERIC_ANCHOR_TEXTS.map(sqlString).join(', ')})
       )
     )`,
  ],
  [
    'issues:target-blank-no-noopener',
    // Same column + legacy fallback split as anchor-text-too-long.
    `is_external = 0 AND content_kind = 'html'
     AND (
       target_blank_no_noopener_count > 0
       OR id IN (
         SELECT from_url_id FROM links
          WHERE LOWER(COALESCE(target, '')) = '_blank'
            AND (
              rel IS NULL
              OR (
                LOWER(rel) NOT LIKE '%noopener%'
                AND LOWER(rel) NOT LIKE '%noreferrer%'
              )
            )
       )
     )`,
  ],
  [
    'issues:external-links-too-many',
    `is_external = 0 AND content_kind = 'html'
     AND id IN (
       SELECT from_url_id FROM links
        WHERE is_internal = 0
        GROUP BY from_url_id
       HAVING COUNT(*) > 100
     )`,
  ],
  [
    'issues:internal-link-to-redirect',
    `is_external = 0 AND content_kind = 'html'
     AND id IN (
       SELECT l.from_url_id
         FROM links l
        WHERE l.is_internal = 1
          AND l.to_url IN (
            SELECT url FROM urls
             WHERE status_code >= 300 AND status_code < 400
          )
     )`,
  ],
  [
    'issues:image-broken-src',
    `is_external = 0 AND content_kind = 'html'
     AND id IN (
       SELECT iu.from_url_id
         FROM image_usages iu
         JOIN images i ON i.id = iu.image_id
        WHERE i.probe_status >= 400 AND i.probe_status < 600
     )`,
  ],
  [
    'issues:image-slow-loading',
    // ≥1 image > 200 KB that the page loads eagerly. Size and lazy are
    // tested on the same usage, so a lazy 300 KB hero next to a small
    // eager logo is not flagged. Usages stored before the per-image `lazy`
    // column (NULL) keep the old page-level test: some image on the page
    // is not lazy.
    `is_external = 0 AND content_kind = 'html'
     AND (
       id IN (
         SELECT iu.from_url_id
           FROM image_usages iu
           JOIN images i ON i.id = iu.image_id
          WHERE i.byte_size > 204800 AND iu.lazy = 0
       )
       OR (
         images_count > 0 AND images_lazy < images_count
         AND id IN (
           SELECT iu.from_url_id
             FROM image_usages iu
             JOIN images i ON i.id = iu.image_id
            WHERE i.byte_size > 204800 AND iu.lazy IS NULL
         )
       )
     )`,
  ],
  [
    'issues:image-too-large',
    // Pages referencing at least one internal image whose probed
    // Content-Length is > 100 KB (the PageSpeed Insights threshold).
    `is_external = 0 AND content_kind = 'html'
     AND id IN (
       SELECT iu.from_url_id
         FROM image_usages iu
         JOIN images i ON i.id = iu.image_id
        WHERE i.is_internal = 1 AND i.byte_size > 102400
     )`,
  ],
  [
    'issues:og-image-too-large',
    // `images.src` is the resolved, normalised address; a relative or
    // entity-escaped raw `og_image` only matches through `og_image_src`.
    // The raw comparison covers rows stored before that column.
    `is_external = 0 AND content_kind = 'html'
     AND og_image IS NOT NULL AND og_image != ''
     AND (
       og_image_src IN (SELECT src FROM images WHERE byte_size > 5242880)
       OR og_image IN (SELECT src FROM images WHERE byte_size > 5242880)
     )`,
  ],
  [
    'issues:twitter-image-too-large',
    `is_external = 0 AND content_kind = 'html'
     AND twitter_image IS NOT NULL AND twitter_image != ''
     AND (
       twitter_image_src IN (SELECT src FROM images WHERE byte_size > 5242880)
       OR twitter_image IN (SELECT src FROM images WHERE byte_size > 5242880)
     )`,
  ],
  // Share images that answered 3xx-unfollowed / 4xx / 5xx to the image
  // probe — the card renders without a picture. Status 0 (no answer, or a
  // private address the probe would not request) is left out: it is not
  // known to be broken.
  [
    'issues:og-image-not-200',
    `is_external = 0 AND content_kind = 'html'
     AND og_image IS NOT NULL AND og_image != ''
     AND (
       og_image_src IN (SELECT src FROM images WHERE probe_status >= 300)
       OR og_image IN (SELECT src FROM images WHERE probe_status >= 300)
     )`,
  ],
  [
    'issues:twitter-image-not-200',
    `is_external = 0 AND content_kind = 'html'
     AND twitter_image IS NOT NULL AND twitter_image != ''
     AND (
       twitter_image_src IN (SELECT src FROM images WHERE probe_status >= 300)
       OR twitter_image IN (SELECT src FROM images WHERE probe_status >= 300)
     )`,
  ],
  [
    'issues:canonical-chain-multi-hop',
    `is_external = 0 AND content_kind = 'html'
     AND canonical IS NOT NULL AND canonical != ''
     AND ${CANONICAL_CMP} != url
     AND EXISTS (
       SELECT 1 FROM urls c2
        WHERE c2.url = ${CANONICAL_CMP_Q}
          AND c2.canonical IS NOT NULL
          AND c2.canonical != ''
          AND COALESCE(NULLIF(c2.canonical_resolved, ''), c2.canonical) != c2.url
          AND COALESCE(NULLIF(c2.canonical_resolved, ''), c2.canonical)
              != ${CANONICAL_CMP_Q}
     )`,
  ],
];

function buildUrlsWhere(params: {
  category?: UrlCategory;
  search?: string;
  /** Silenced checks — their categories match no rows. */
  disabledIssues?: ReadonlySet<string>;
  /** Per-project severity changes, for the severity rollups. */
  severityOverrides?: IssueSeverityOverrides;
  filter?: AdvancedFilter;
}): { whereSql: string; args: (string | number)[] } {
  const where: string[] = [];
  const args: (string | number)[] = [];

  const cat = params.category ?? 'all';
  if (cat !== 'all') {
    const clause = categoryWhereClause(cat, params.disabledIssues, params.severityOverrides);
    if (clause) where.push(clause);
  }

  if (params.search) {
    const urlSql = urlMatchSql('url', params.search, 'contains', args);
    const titleSql = textMatchSql('title', params.search, 'contains', args);
    where.push(`(${urlSql} OR ${titleSql})`);
  }

  if (params.filter) {
    const adv = buildAdvancedFilterSql(params.filter, args);
    if (adv) where.push(adv);
  }

  return {
    whereSql: where.length ? `WHERE ${where.join(' AND ')}` : '',
    args,
  };
}

const ALLOWED_FILTER_FIELDS: ReadonlySet<FilterField> = new Set<FilterField>([
  'url',
  'content_kind',
  'status_code',
  'indexability',
  'title',
  'title_length',
  'meta_description',
  'meta_description_length',
  'h1',
  'h1_length',
  'h1_count',
  'h2_count',
  'word_count',
  'content_type',
  'content_length',
  'response_time_ms',
  'depth',
  'inlinks',
  'outlinks',
  'canonical',
  'meta_robots',
  'x_robots_tag',
  'redirect_target',
  'images_count',
  'images_missing_alt',
  'mark_color',
  'note',
]);

/** Advanced-filter fields whose column holds a URL. */
const URL_FILTER_FIELDS: ReadonlySet<FilterField> = new Set<FilterField>([
  'url',
  'canonical',
  'redirect_target',
]);

function buildAdvancedFilterSql(
  filter: AdvancedFilter,
  args: (string | number)[],
): string | null {
  const groupSqls: string[] = [];
  for (const group of filter.groups) {
    const clauseSqls: string[] = [];
    for (const clause of group.clauses) {
      const sql = buildClauseSql(clause, args);
      if (sql) clauseSqls.push(sql);
    }
    if (clauseSqls.length > 0) {
      groupSqls.push(`(${clauseSqls.join(' AND ')})`);
    }
  }
  if (groupSqls.length === 0) return null;
  return `(${groupSqls.join(' OR ')})`;
}

/**
 * The Indexability column's three verdicts as SQL, split the way the grid
 * splits them: `indexable`, the two `unknown:*` codes (never requested, so
 * never judged), and every other code non-indexable. The stored codes are
 * what the filter has to compare — the words on screen are translated, so
 * typing "İndekslenemez" or "Non indexable" matched nothing.
 * `indexability` is NOT NULL, so `NOT (…)` needs no NULL arm.
 */
const INDEXABILITY_VERDICT_SQL: ReadonlyMap<string, string> = new Map([
  ['indexable', `(indexability = 'indexable')`],
  ['unknown', `(indexability IN ('unknown:bot-blocked', 'unknown:skipped'))`],
  [
    'non-indexable',
    `(indexability NOT IN ('indexable', 'unknown:bot-blocked', 'unknown:skipped'))`,
  ],
]);

function buildClauseSql(c: FilterClause, args: (string | number)[]): string | null {
  // The column expression `col` is interpolated into the SQL string, so it
  // must never carry unchecked input.
  let col: string;
  if (c.field === 'extraction') {
    // Custom-extraction field → pull the named value out of the
    // `extraction_results` JSON map. The key is embedded in a single-quoted
    // SQL literal AND a JSON path, so: reject `"` / `\` (would break the
    // path) and SQL-escape `'`. Unicode / spaces / normal punctuation pass.
    const key = c.extractionKey ?? '';
    if (key.length === 0 || key.length > 128 || key.includes('"') || key.includes('\\')) {
      return null;
    }
    const safeKey = key.replace(/'/g, "''");
    // NULLIF('' → NULL) so json_extract never sees a non-JSON empty string
    // (which would raise "malformed JSON" and fail the whole query); NULL
    // input yields NULL, matching a page that carries no extraction data.
    col = `json_extract(NULLIF(extraction_results, ''), '$."${safeKey}"')`;
  } else if (c.field === 'indexability_status') {
    // Same column as `indexability`; the value is one full code.
    col = 'indexability';
  } else {
    // Whitelist-check the column name for the same reason.
    if (!ALLOWED_FILTER_FIELDS.has(c.field)) return null;
    col = c.field;
  }
  if (c.field === 'indexability' && (c.operator === 'equals' || c.operator === 'not_equals')) {
    const verdict = INDEXABILITY_VERDICT_SQL.get(c.value);
    // Any other value is matched as text against the stored code, as before.
    if (verdict) return c.operator === 'equals' ? verdict : `NOT ${verdict}`;
  }
  // "No colour" is a choice of its own, stored as NULL.
  if (c.field === 'mark_color' && c.value === URL_MARK_NONE) {
    if (c.operator === 'equals') return 'mark_color IS NULL';
    if (c.operator === 'not_equals') return 'mark_color IS NOT NULL';
  }
  // URL columns are stored percent-encoded: match their readable form too.
  const match = URL_FILTER_FIELDS.has(c.field) ? urlMatchSql : textMatchSql;
  switch (c.operator) {
    case 'contains':
      return match(col, c.value, 'contains', args);
    case 'not_contains':
      return `(NOT (${match(col, c.value, 'contains', args)}) OR ${col} IS NULL)`;
    case 'equals':
      args.push(c.value);
      return `${col} = ?`;
    case 'not_equals':
      args.push(c.value);
      return `(${col} != ? OR ${col} IS NULL)`;
    case 'starts_with':
      return match(col, c.value, 'starts_with', args);
    case 'ends_with':
      return match(col, c.value, 'ends_with', args);
    case 'is_empty':
      return `(${col} IS NULL OR ${col} = '')`;
    case 'is_not_empty':
      return `(${col} IS NOT NULL AND ${col} != '')`;
    case 'gt':
    case 'lt':
    case 'gte':
    case 'lte': {
      const n = Number(c.value);
      if (!Number.isFinite(n)) return null;
      args.push(n);
      const op =
        c.operator === 'gt' ? '>' : c.operator === 'lt' ? '<' : c.operator === 'gte' ? '>=' : '<=';
      return `${col} ${op} ?`;
    }
  }
}

/**
 * A `category` argument from outside the app (MCP server, assistant tools)
 * as a filter `queryUrls` understands. An unknown string would fall through
 * `categoryWhereClause` to "no clause" and return the whole crawl under the
 * label asked for, so it is refused instead. A sidebar counter name
 * (`issues:h1Missing` or `h1Missing`, as `getOverviewCounts` names them) is
 * accepted as its category.
 */
export function resolveUrlCategory(raw: unknown): UrlCategory {
  if (raw === undefined || raw === null || raw === '') return 'all';
  if (typeof raw !== 'string') throw new Error('`category` must be a string.');
  const name = raw.trim();
  if (name === 'all' || categoryWhereClause(name as UrlCategory) !== null) {
    return name as UrlCategory;
  }
  const viaCounter = issueCategoryForCounter(name);
  if (viaCounter) return viaCounter;
  throw new Error(
    `Unknown category "${raw}". Pass a category from top_issues (e.g. "issues:h1-missing"), ` +
      'or one of "all", "internal:html", "external:all", "status:4xx", "indexability:non-indexable".',
  );
}

export function categoryWhereClause(
  cat: UrlCategory,
  /** Silenced issue checks (Settings → Issues): their filter matches nothing. */
  disabledIssues?: ReadonlySet<string>,
  /** Per-project severity changes (Settings → Issues) for the rollups. */
  severityOverrides?: IssueSeverityOverrides,
): string | null {
  if (disabledIssues?.has(cat)) return '1 = 0';
  switch (cat) {
    case 'all':
      return null;
    case 'internal:all':
      return 'is_external = 0';
    case 'internal:html':
      return "is_external = 0 AND content_kind = 'html'";
    case 'internal:js':
      return "is_external = 0 AND content_kind = 'js'";
    case 'internal:css':
      return "is_external = 0 AND content_kind = 'css'";
    case 'internal:image':
      return "is_external = 0 AND content_kind = 'image'";
    case 'internal:pdf':
      return "is_external = 0 AND content_kind = 'pdf'";
    case 'internal:font':
      return "is_external = 0 AND content_kind = 'font'";
    case 'internal:other':
      return "is_external = 0 AND content_kind = 'other'";
    case 'external:all':
      return 'is_external = 1';
    case 'external:html':
      return "is_external = 1 AND content_kind = 'html'";
    case 'external:other':
      return "is_external = 1 AND content_kind != 'html'";
    case 'status:blocked-robots':
      return "indexability = 'non-indexable:robots-blocked'";
    case 'status:bot-blocked':
      // Bot protection (Cloudflare challenge, WAF block) or a rate limit
      // answered instead of the page. Stored with a NULL status — it is
      // the CDN's answer, not the page's — so no 4xx check (broken links,
      // Non-200 in Sitemap, canonical targets…) reports a page that may
      // be perfectly fine.
      return "indexability = 'unknown:bot-blocked'";
    case 'status:no-response':
      // A request that got no answer — timeout, refused connection, DNS.
      // Both writers of such a row (a failed page fetch, a failed external
      // probe) mark it `non-indexable:no-response`. Keying on a NULL status
      // instead swept in every row that was never requested: robots-blocked
      // URLs, skipped private addresses, and external link stubs nobody
      // probed — in List mode, where outlinks are recorded but not checked,
      // a healthy 5-URL list read as 70 % No Response.
      return "indexability = 'non-indexable:no-response'";
    case 'status:2xx':
      return 'status_code >= 200 AND status_code < 300';
    case 'status:3xx':
      return 'status_code >= 300 AND status_code < 400';
    case 'status:4xx':
      return 'status_code >= 400 AND status_code < 500';
    case 'status:5xx':
      return 'status_code >= 500 AND status_code < 600';
    case 'security:https':
      return "url LIKE 'https://%'";
    case 'security:http':
      return "url LIKE 'http://%'";
    // Indexability is a property of pages, not of the resources they
    // pull in: a font or a stylesheet is stored as `indexable` with a
    // 2xx status, and counting those as indexable URLs inflates the
    // headline stat and fills the Directives tab with rows no directive
    // can apply to. Every member of this group therefore carries the
    // same internal-HTML scope. `indexable` additionally requires a
    // response — a URL we never fetched isn't indexable.
    case 'indexability:indexable':
      return `is_external = 0 AND content_kind = 'html'
              AND indexability = 'indexable' AND status_code IS NOT NULL`;
    case 'indexability:non-indexable':
      return `is_external = 0 AND content_kind = 'html'
              AND indexability LIKE 'non-indexable%'`;
    case 'indexability:noindex':
      return `is_external = 0 AND content_kind = 'html'
              AND indexability = 'non-indexable:noindex'`;
    case 'indexability:canonicalised':
      return `is_external = 0 AND content_kind = 'html'
              AND indexability = 'non-indexable:canonical'`;
    case 'indexability:blocked-robots':
      return `is_external = 0 AND content_kind = 'html'
              AND indexability = 'non-indexable:robots-blocked'`;
    case 'issues:title-missing':
      // Gate on 2xx: redirects / error pages have no body, so a NULL title
      // there isn't a "missing title" — matches getIssuesCounts.titleMissing.
      return `is_external = 0 AND content_kind = 'html'
              AND status_code >= 200 AND status_code < 300
              AND (title IS NULL OR title = '')`;
    case 'issues:title-too-long':
      return "is_external = 0 AND content_kind = 'html' AND title_length > 60";
    case 'issues:title-too-short':
      return "is_external = 0 AND content_kind = 'html' AND title_length > 0 AND title_length < 30";
    case 'issues:title-duplicate':
      return `is_external = 0 AND content_kind = 'html' AND title IS NOT NULL AND title != ''
              AND title IN (
                SELECT title FROM urls
                WHERE is_external = 0 AND content_kind = 'html'
                  AND title IS NOT NULL AND title != ''
                GROUP BY title HAVING COUNT(*) > 1
              )`;
    case 'issues:meta-missing':
      return `is_external = 0 AND content_kind = 'html'
              AND status_code >= 200 AND status_code < 300
              AND (meta_description IS NULL OR meta_description = '')`;
    case 'issues:meta-too-long':
      return "is_external = 0 AND content_kind = 'html' AND meta_description_length > 160";
    case 'issues:meta-too-short':
      return "is_external = 0 AND content_kind = 'html' AND meta_description_length > 0 AND meta_description_length < 120";
    case 'issues:meta-duplicate':
      return `is_external = 0 AND content_kind = 'html' AND meta_description IS NOT NULL AND meta_description != ''
              AND meta_description IN (
                SELECT meta_description FROM urls
                WHERE is_external = 0 AND content_kind = 'html'
                  AND meta_description IS NOT NULL AND meta_description != ''
                GROUP BY meta_description HAVING COUNT(*) > 1
              )`;
    case 'issues:h1-missing':
      return `is_external = 0 AND content_kind = 'html'
              AND status_code >= 200 AND status_code < 300
              AND (h1 IS NULL OR h1 = '')`;
    case 'issues:h1-duplicate':
      return `is_external = 0 AND content_kind = 'html' AND h1 IS NOT NULL AND h1 != ''
              AND h1 IN (
                SELECT h1 FROM urls
                WHERE is_external = 0 AND content_kind = 'html'
                  AND h1 IS NOT NULL AND h1 != ''
                GROUP BY h1 HAVING COUNT(*) > 1
              )`;
    case 'issues:h1-multiple':
      return "is_external = 0 AND content_kind = 'html' AND h1_count > 1";
    case 'issues:heading-skipped-level':
      // Skipped-level heading detection — counts source-order events
      // where two consecutive headings differ by more than one tier
      // (e.g. h1 → h3, h2 → h5). Computed during HTML parse and
      // stored as `heading_order_violations`.
      return `is_external = 0 AND content_kind = 'html' AND heading_order_violations > 0`;
    case 'issues:multiple-canonicals':
      // More than one `<link rel="canonical">` on a page is a confusion
      // signal — Google may pick any of them, defeating the canonical's
      // purpose.
      return "is_external = 0 AND content_kind = 'html' AND canonical_count > 1";
    case 'issues:canonical-missing':
      // HTML 2xx pages that declare neither a `<link rel="canonical">`
      // nor a `Link: rel="canonical"` HTTP header. Without a canonical
      // hint, search engines pick one themselves — possibly the wrong
      // variant on duplicate-prone sites.
      return `is_external = 0 AND content_kind = 'html'
              AND status_code >= 200 AND status_code < 300
              AND (canonical IS NULL OR canonical = '')
              AND (canonical_http IS NULL OR canonical_http = '')`;
    case 'issues:canonical-self-referencing':
      // Informational filter: this page's canonical points back to
      // itself — the typical "good" state for a primary URL.
      return `is_external = 0 AND content_kind = 'html'
              AND canonical IS NOT NULL AND ${CANONICAL_CMP} = url`;
    case 'issues:canonical-non-self':
      // Page canonical points to a different URL — this page is
      // canonicalised to another. Often intentional (paginated /
      // duplicates) but always worth surfacing.
      return `is_external = 0 AND content_kind = 'html'
              AND canonical IS NOT NULL AND canonical != ''
              AND ${CANONICAL_CMP} != url`;
    case 'issues:canonical-mismatch':
      // HTML and HTTP-header canonicals both exist but disagree —
      // Google picks one unpredictably. Always a misconfiguration.
      // `canonical_http` is already absolute, so the HTML side has to be
      // resolved too or every relative canonical reads as a mismatch.
      return `is_external = 0 AND content_kind = 'html'
              AND canonical IS NOT NULL AND canonical != ''
              AND canonical_http IS NOT NULL AND canonical_http != ''
              AND ${CANONICAL_CMP} != canonical_http`;
    case 'issues:canonical-conflicting':
      // Two or more `<link rel="canonical">` elements resolving to
      // DIFFERENT targets. `multiple-canonicals` only counts repeated
      // tags — often a CMS and a plugin emitting the same href, which is
      // harmless. Disagreeing targets are the real defect: search engines
      // discard all of them and choose a canonical themselves.
      return `is_external = 0 AND content_kind = 'html'
              AND canonical_distinct_count > 1`;
    case 'issues:canonical-cross-domain':
      // Canonical points at a different registrable domain. Legitimate
      // for syndicated content, but far more often a migration or staging
      // leak that hands the page's ranking signals to another site.
      return `is_external = 0 AND content_kind = 'html'
              AND canonical_cross_domain = 1`;
    case 'issues:noindex-canonical-conflict':
      // The page says "don't index me" AND "the authoritative version is
      // over there". Contradictory: the noindex wins, so the canonical's
      // consolidation never happens and the target gains nothing — while
      // a crawler following the canonical may propagate the noindex.
      return `is_external = 0 AND content_kind = 'html'
              AND canonical IS NOT NULL AND canonical != ''
              AND ${CANONICAL_CMP} != url
              AND (meta_robots LIKE '%noindex%' OR meta_robots LIKE '%none%' OR x_robots_tag LIKE '%noindex%' OR x_robots_tag LIKE '%none%')`;
    case 'issues:redirect-to-noindex':
      // A redirect whose final destination is noindexed — the redirect
      // spends its link equity on a page that will never be indexed.
      // Uses `redirect_final_url` (written by the post-crawl chain walk)
      // so multi-hop chains are judged on their real terminus.
      return `is_external = 0 AND content_kind = 'html'
              AND status_code >= 300 AND status_code < 400
              AND redirect_final_url IS NOT NULL AND redirect_final_url != ''
              AND EXISTS (
                SELECT 1 FROM urls t WHERE t.url = urls.redirect_final_url
                  AND t.indexability = 'non-indexable:noindex'
              )`;
    case 'issues:canonical-to-non-200':
      // Canonical points to a URL we crawled and it returned 4xx/5xx —
      // major SEO bug, the canonical is broken. 3xx is excluded here
      // because redirects are surfaced separately under
      // `issues:canonical-to-redirect` to keep the two filters disjoint.
      return `is_external = 0 AND content_kind = 'html'
              AND canonical IS NOT NULL AND canonical != ''
              AND EXISTS (
                SELECT 1 FROM urls t WHERE t.url = ${CANONICAL_CMP_Q}
                  AND t.status_code IS NOT NULL
                  AND (t.status_code < 200 OR t.status_code >= 400)
              )`;
    case 'issues:canonical-to-redirect':
      // Canonical points to a 3xx URL — the canonical chain has an extra
      // hop that defeats its purpose. Google may consolidate to the
      // final URL but it's a wasted signal.
      return `is_external = 0 AND content_kind = 'html'
              AND canonical IS NOT NULL AND canonical != ''
              AND EXISTS (
                SELECT 1 FROM urls t WHERE t.url = ${CANONICAL_CMP_Q}
                  AND t.status_code >= 300 AND t.status_code < 400
              )`;
    case 'issues:canonical-to-noindex':
      // Canonical implies "use this as authoritative"; noindex says
      // "don't index". Contradictory — page sends mixed signals to
      // search engines. Only when the canonical points elsewhere: a
      // noindexed page naming itself as canonical (a cart, an account
      // page) asks for nothing contradictory — the noindex simply wins.
      return `is_external = 0 AND content_kind = 'html'
              AND canonical IS NOT NULL AND canonical != ''
              AND ${CANONICAL_CMP} != url
              AND EXISTS (
                SELECT 1 FROM urls t WHERE t.url = ${CANONICAL_CMP_Q}
                  AND t.indexability = 'non-indexable:noindex'
              )`;
    case 'issues:high-boilerplate':
      // V2 Faz 14 #5 — Page's unique 5-word shingles are >50%
      // boilerplate (shingles that repeat across >30% of the sampled
      // 2K pages — typically nav / footer / sidebar copy). High
      // coverage = templated thin content; the actual unique body is
      // a small fraction of the rendered page. Excludes pages that
      // weren't in the sample (NULL coverage) so the filter never
      // false-positives on bodies we never analysed.
      return `is_external = 0 AND content_kind = 'html'
              AND boilerplate_coverage IS NOT NULL
              AND boilerplate_coverage > 50`;
    case 'issues:canonical-conflict-near-duplicate':
      // V2 Faz 14 — two pages clustered as near-duplicates (same
      // SimHash band / cluster_id > 0) but pointing to DIFFERENT
      // canonicals. Classic CMS misconfig: localised variants or
      // pagination shards drift apart on the canonical signal even
      // though Google sees them as the same content. Distinct from
      // `issues:canonical-mismatch` (HTML vs HTTP header on the same
      // page); this is cross-page within a near-duplicate cluster.
      // Excludes singletons (cluster_id = 0) and pages without a
      // declared canonical (those are caught by `issues:canonical-missing`).
      // `u2.cluster_id > 0` looks redundant and is not: idx_urls_cluster_id
      // is partial on exactly that condition, and without it SQLite walks
      // every internal URL once per clustered page (138 s at 100K URLs,
      // 24 ms with it).
      return `is_external = 0 AND content_kind = 'html'
              AND cluster_id > 0 AND cluster_size > 1
              AND canonical IS NOT NULL AND canonical != ''
              AND EXISTS (
                SELECT 1 FROM urls u2
                WHERE u2.cluster_id = urls.cluster_id AND u2.cluster_id > 0
                  AND u2.is_external = 0 AND u2.content_kind = 'html'
                  AND u2.canonical IS NOT NULL AND u2.canonical != ''
                  AND COALESCE(NULLIF(u2.canonical_resolved, ''), u2.canonical)
                      != ${CANONICAL_CMP_Q}
                  AND u2.url != urls.url
              )`;
    case 'issues:content-thin':
      // 2xx only — a text/html 404 template is short by design and was
      // being counted as thin content. Indexable only: a noindexed cart or
      // a page canonicalised elsewhere never competes in search, so its
      // word count says nothing about content quality.
      return `${INDEXABLE_HTML_SCOPE} AND indexability = 'indexable'
              AND word_count IS NOT NULL AND word_count < 300`;
    case 'issues:spelling-grammar':
      return `is_external = 0 AND content_kind = 'html' AND EXISTS (
                SELECT 1 FROM spelling_results s
                 WHERE s.url = urls.url AND s.status = 'ok' AND s.match_count > 0
              )`;
    case 'issues:response-slow':
      return "is_external = 0 AND content_kind = 'html' AND response_time_ms > 1000";
    case 'issues:response-very-slow':
      return "is_external = 0 AND content_kind = 'html' AND response_time_ms > 3000";
    case 'issues:page-large':
      return "is_external = 0 AND content_kind = 'html' AND content_length > 1048576";
    case 'issues:url-too-long':
      return "is_external = 0 AND content_kind = 'html' AND LENGTH(url) > 2048";
    case 'issues:url-uppercase':
      // GLOB with [A-Z] is case-sensitive — unlike LIKE which isn't.
      return `is_external = 0 AND content_kind = 'html' AND ${URL_HAS_UPPERCASE}`;
    case 'issues:url-underscore':
      return "is_external = 0 AND content_kind = 'html' AND INSTR(url, '_') > 0";
    case 'issues:url-multiple-slashes':
      // Strip the `scheme://` prefix, then check for any `//` that remains
      // (path / query doubled slashes aren't usually intentional).
      return "is_external = 0 AND content_kind = 'html' AND INSTR(SUBSTR(url, INSTR(url, '://') + 3), '//') > 0";
    case 'issues:url-non-ascii':
      // Byte-length (BLOB cast) > character length only when the string
      // contains multi-byte UTF-8, i.e. any non-ASCII code point.
      return `is_external = 0 AND content_kind = 'html' AND ${URL_HAS_NON_ASCII}`;
    case 'issues:lang-missing':
      return `is_external = 0 AND content_kind = 'html'
              AND status_code >= 200 AND status_code < 300
              AND (lang IS NULL OR lang = '')`;
    case 'issues:mobile-parity-mismatch':
      // The alternate-UA fetch disagreed with the crawl on at least one SEO
      // field — the site serves different signals to phones and desktops.
      return "is_external = 0 AND content_kind = 'html' AND mobile_parity_diff > 0";
    case 'issues:content-wider-than-screen':
      // The JS-render mobile-usability audit measured the document wider
      // than its 375 px viewport (same 4 px tolerance as `fitsViewport`).
      // `mobile_usable = -1` marks pages never audited — excluded so only
      // measured pages are flagged.
      return "is_external = 0 AND content_kind = 'html' AND mobile_usable >= 0 AND mobile_overflow_px > 4";
    case 'issues:viewport-missing':
      return `is_external = 0 AND content_kind = 'html'
              AND status_code >= 200 AND status_code < 300
              AND (viewport IS NULL OR viewport = '')`;
    case 'issues:og-missing':
      return `is_external = 0 AND content_kind = 'html'
              AND status_code >= 200 AND status_code < 300
              AND (og_title IS NULL OR og_title = '')
              AND (og_description IS NULL OR og_description = '')
              AND (og_image IS NULL OR og_image = '')`;
    case 'issues:og-incomplete':
      // Some OpenGraph markup, but not the four properties the protocol
      // requires (title, type, image, url) — platforms fall back to
      // scraping, or show a bare link.
      return `is_external = 0 AND content_kind = 'html'
              AND status_code >= 200 AND status_code < 300
              AND (COALESCE(og_title, '') != '' OR COALESCE(og_description, '') != ''
                   OR COALESCE(og_image, '') != '' OR COALESCE(og_type, '') != ''
                   OR COALESCE(og_url, '') != '')
              AND (COALESCE(og_title, '') = '' OR COALESCE(og_type, '') = ''
                   OR COALESCE(og_image, '') = '' OR COALESCE(og_url, '') = '')`;
    case 'issues:twitter-incomplete':
      // An X card that cannot render. X falls back to og:title / og:image,
      // so only the true gaps count: twitter:* tags with no twitter:card,
      // a card with no title anywhere, or a large-image card with no image.
      return `is_external = 0 AND content_kind = 'html'
              AND status_code >= 200 AND status_code < 300
              AND (
                (COALESCE(twitter_card, '') = ''
                  AND (COALESCE(twitter_title, '') != '' OR COALESCE(twitter_description, '') != ''
                       OR COALESCE(twitter_image, '') != ''))
                OR (COALESCE(twitter_card, '') != ''
                  AND COALESCE(twitter_title, '') = '' AND COALESCE(og_title, '') = '')
                OR (LOWER(COALESCE(twitter_card, '')) = 'summary_large_image'
                  AND COALESCE(twitter_image, '') = '' AND COALESCE(og_image, '') = '')
              )`;
    case 'issues:twitter-missing':
      // Twitter card is “missing” if there’s no twitter:card tag AND no
      // twitter:image — the minimum pair needed for a valid preview.
      return `is_external = 0 AND content_kind = 'html'
              AND status_code >= 200 AND status_code < 300
              AND (twitter_card IS NULL OR twitter_card = '')
              AND (twitter_image IS NULL OR twitter_image = '')`;
    // HSTS on HTTP is meaningless — only flag HTTPS pages. X-Frame-Options
    // and X-Content-Type-Options matter on any HTML response regardless
    // of scheme, so they're only scheme-gated on a per-page basis. All three
    // are gated on 2xx so redirect / error responses aren't flagged.
    case 'issues:hsts-missing':
      return `is_external = 0 AND content_kind = 'html'
              AND status_code >= 200 AND status_code < 300
              AND url LIKE 'https://%' AND (hsts IS NULL OR hsts = '')`;
    case 'issues:x-frame-options-missing':
      return `is_external = 0 AND content_kind = 'html'
              AND status_code >= 200 AND status_code < 300
              AND (x_frame_options IS NULL OR x_frame_options = '')`;
    case 'issues:x-content-type-options-missing':
      return `is_external = 0 AND content_kind = 'html'
              AND status_code >= 200 AND status_code < 300
              AND (x_content_type_options IS NULL OR x_content_type_options = '')`;
    case 'issues:csp-missing':
      return `is_external = 0 AND content_kind = 'html'
              AND status_code >= 200 AND status_code < 300
              AND (csp IS NULL OR csp = '')`;
    case 'issues:structured-data-missing':
      // "Missing" = no valid JSON-LD block AND no malformed block either,
      // AND no Microdata `[itemscope]`, AND no RDFa attributes. Schema.org
      // accepts all three formats, so a page using only Microdata isn't
      // missing structured data even though JSON-LD is empty.
      return `is_external = 0 AND content_kind = 'html'
              AND status_code >= 200 AND status_code < 300
              AND schema_block_count = 0 AND schema_invalid_count = 0
              AND microdata_count = 0 AND rdfa_count = 0`;
    case 'issues:structured-data-invalid':
      return `is_external = 0 AND content_kind = 'html' AND schema_invalid_count > 0`;
    case 'issues:pagination-broken':
      // Page declares a rel=next/prev whose target was crawled and came
      // back as 4xx/5xx — actionable: the pagination chain is broken.
      return `is_external = 0 AND content_kind = 'html'
              AND (
                (pagination_next IS NOT NULL AND EXISTS (
                  SELECT 1 FROM urls t WHERE t.url = urls.pagination_next
                    AND t.status_code >= 400 AND t.status_code < 600))
                OR (pagination_prev IS NOT NULL AND EXISTS (
                  SELECT 1 FROM urls t WHERE t.url = urls.pagination_prev
                    AND t.status_code >= 400 AND t.status_code < 600))
              )`;
    case 'issues:hreflang-x-default-missing':
      // Page declares hreflang alternates but no `x-default` — Google's
      // recommended fallback for unmatched languages.
      return `is_external = 0 AND content_kind = 'html'
              AND hreflang_count > 0
              AND (hreflangs IS NULL OR INSTR(hreflangs, '"x-default"') = 0)`;
    case 'issues:mixed-content':
      // HTTPS pages that load at least one http:// subresource. The page
      // itself must be HTTPS for this to be meaningful — mixed_content_count
      // is always 0 on http:// pages by construction.
      return `is_external = 0 AND content_kind = 'html'
              AND url LIKE 'https://%' AND mixed_content_count > 0`;
    case 'issues:favicon-missing':
      // 2xx only — a 3xx redirect or a text/html error page carries no
      // favicon by nature, so scoping to INTERNAL_HTML alone reported every
      // redirect and error template as "favicon missing".
      return `${INDEXABLE_HTML_SCOPE}
              AND (favicon IS NULL OR favicon = '')`;
    case 'issues:redirect-loop':
      return "is_external = 0 AND content_kind = 'html' AND redirect_loop = 1";
    case 'issues:redirect-canonical-chain':
      // The redirect lands on a page that then canonicalises elsewhere —
      // two signals pointing at different "real" URLs. Chain length on a
      // 3xx row is measured from the redirect's terminal page.
      return 'is_external = 0 AND status_code >= 300 AND status_code < 400 AND canonical_chain_length > 0';
    case 'issues:redirect-chain-long':
      // 3 hops is the conservative SF threshold — every extra redirect
      // multiplies link-equity loss and crawl-budget waste.
      return "is_external = 0 AND content_kind = 'html' AND redirect_chain_length > 3";
    case 'issues:redirect-self':
      // Redirect target equals the URL itself — a self-loop. Always
      // broken regardless of `followRedirects`.
      return "is_external = 0 AND content_kind = 'html' AND redirect_target IS NOT NULL AND redirect_target = url";
    case 'issues:url-many-params':
      // 5+ query params usually means session IDs / faceted-nav explosion.
      return "is_external = 0 AND content_kind = 'html' AND query_param_count > 5";
    case 'issues:compression-missing':
      // No Content-Encoding on a successful HTML response = ~70% wasted
      // bandwidth. Skip the scheme-less and non-200 noise.
      return `is_external = 0 AND content_kind = 'html'
              AND status_code >= 200 AND status_code < 300
              AND (content_encoding IS NULL OR content_encoding = '')`;
    case 'issues:non-indexable-in-sitemap':
      // URL declared in sitemap but our crawl found it non-indexable
      // (noindex, canonical-to-other, blocked, redirect, …) — Google flags
      // this as a serious sitemap-quality issue.
      return `is_external = 0 AND indexability LIKE 'non-indexable%'
              AND EXISTS (SELECT 1 FROM sitemap_urls s WHERE s.url = urls.url)`;
    case 'issues:non-200-in-sitemap':
      return `is_external = 0
              AND status_code IS NOT NULL
              AND (status_code < 200 OR status_code >= 300)
              AND EXISTS (SELECT 1 FROM sitemap_urls s WHERE s.url = urls.url)`;
    case 'issues:image-missing-alt':
      return "is_external = 0 AND content_kind = 'html' AND images_missing_alt > 0";
    case 'issues:meta-refresh-used':
      // Any HTML page that declares a `<meta http-equiv="refresh">` —
      // Google explicitly recommends 301 over meta refresh, so every
      // occurrence is worth surfacing.
      return `is_external = 0 AND content_kind = 'html'
              AND meta_refresh IS NOT NULL AND meta_refresh != ''`;
    case 'issues:charset-mismatch':
      // Header and document name different encodings. The header wins in
      // every browser, so the document's own declaration is ignored and
      // the text renders as mojibake. Both sides are stored canonicalised
      // (WHATWG names), so `utf8` vs `UTF-8` never reads as a mismatch.
      return `is_external = 0 AND content_kind = 'html'
              AND http_charset IS NOT NULL AND meta_charset IS NOT NULL
              AND http_charset != meta_charset`;
    case 'issues:canonical-outside-head':
      // `rel=canonical` inside <body> is ignored by search engines — the
      // page has no canonical as far as they're concerned.
      return "is_external = 0 AND content_kind = 'html' AND canonical_outside_head > 0";
    case 'issues:hreflang-outside-head':
      // Same as above for hreflang: links in <body> are never read, so the
      // page has no alternates as far as search engines are concerned.
      return "is_external = 0 AND content_kind = 'html' AND hreflang_outside_head > 0";
    case 'issues:lang-content-mismatch':
      // html[lang] names a language the main content clearly isn't in
      // (different writing system, or none of its function words while
      // dense with another language's). See core/content-language.ts.
      return "is_external = 0 AND content_kind = 'html' AND lang_mismatch = 1";
    case 'issues:soft-404':
      // 2xx page that tells the visitor it doesn't exist: "not found"
      // wording in the title/H1 over a near-empty page, or the site's own
      // 404 template served with 200.
      return `is_external = 0 AND content_kind = 'html'
              AND status_code BETWEEN 200 AND 299 AND soft_404 > 0`;
    case 'issues:redirect-chain':
      // Two or more redirects before the final URL, reported once at the
      // first URL of the chain (a URL some redirect points at is a middle
      // hop, not a start). `NOT IN` collects the targets once; the same test
      // as a correlated NOT EXISTS scanned the whole table per chain, as
      // `redirect_target` has no index.
      return `is_external = 0
              AND redirect_chain_length >= 2
              AND url NOT IN (SELECT p.redirect_target FROM urls p WHERE p.redirect_target IS NOT NULL)`;
    case 'issues:blocked-by-robots':
      // Internal URLs the site links to but robots.txt forbids crawling —
      // the links spend equity on pages search engines can't fetch.
      return `is_external = 0 AND indexability = 'non-indexable:robots-blocked' AND inlinks > 0`;
    case 'issues:noindex-js-injected':
      // Noindex that exists only after JavaScript runs: confirmed by the
      // rendered DOM in JS mode, or an inline script that writes it.
      return "is_external = 0 AND content_kind = 'html' AND js_noindex > 0";
    case 'issues:title-changed-by-js':
      return "is_external = 0 AND content_kind = 'html' AND js_title_changed > 0";
    case 'issues:charset-missing':
      // HTML 2xx page declares no charset anywhere — neither
      // `<meta charset>` / `<meta http-equiv="Content-Type">` nor the
      // HTTP Content-Type header. Browsers fall back to a guess, which
      // can mojibake non-ASCII content.
      return `is_external = 0 AND content_kind = 'html'
              AND status_code >= 200 AND status_code < 300
              AND (charset IS NULL OR charset = '')`;
    case 'issues:amp-validation-errors':
      // V2 Faz 16 — AMP smoke validation. Page declares itself AMP via
      // `<html ⚡>` / `<html amp>` but trips one or more of the
      // hand-rolled spec checks (missing boilerplate, missing runtime,
      // forbidden script/style tags, etc). The JSON column contains
      // the error code list; presence of any non-empty value other
      // than "[]" means at least one rule failed.
      return `is_external = 0 AND content_kind = 'html'
              AND amp_page = 1
              AND amp_validation_errors IS NOT NULL
              AND amp_validation_errors != ''
              AND amp_validation_errors != '[]'`;
    // Broken-link categories drive the BrokenLinksTab view (via
    // `queryBrokenLinks`); they describe LINK rows, not URL rows, so they
    // can't be expressed as a `urls` predicate. Returning null used to mean
    // "no clause" — so when the Links tab quick-filter offered "Broken
    // Internal" it dropped the filter entirely and displayed the WHOLE
    // crawl under that label. Match nothing instead: an empty table is
    // obviously not "every URL is a broken link".
    case 'issues:broken-links-all':
    case 'issues:broken-links-internal':
    case 'issues:broken-links-external':
      return '1 = 0';
    case 'issues:near-duplicate':
      // SimHash cluster size > 1 means at least one other crawled page
      // landed within the configured Hamming-distance threshold of this
      // one. cluster_id > 0 guards against pre-recompute state.
      return `is_external = 0 AND content_kind = 'html'
              AND cluster_id > 0 AND cluster_size > 1`;
    case 'issues:duplicate-content-exact':
      // Exact body-text collision (FNV-1a over the normalised token
      // stream). Stricter than near-duplicate — useful for spotting
      // accidental ?utm= or session-id variants the URL canonicaliser
      // missed.
      return `is_external = 0 AND content_kind = 'html'
              AND content_hash IS NOT NULL AND content_hash != ''
              AND content_hash IN (
                SELECT content_hash FROM urls
                WHERE is_external = 0 AND content_kind = 'html'
                  AND content_hash IS NOT NULL AND content_hash != ''
                GROUP BY content_hash HAVING COUNT(*) > 1
              )`;
    case 'issues:hreflang-invalid-code':
      // Page declares one or more hreflang entries whose lang token is
      // not a valid BCP-47 / `x-default` value. Silent SEO bug — Google
      // ignores invalid entries instead of warning.
      return `is_external = 0 AND content_kind = 'html'
              AND hreflang_invalid_count > 0`;
    case 'issues:hreflang-self-ref-missing':
      // Page declares hreflang alternates but does not list itself —
      // Google MUST-have. Without it, the cluster is asymmetric and
      // Google may pick any of the alternates as the canonical instead.
      return `is_external = 0 AND content_kind = 'html'
              AND hreflang_count > 0
              AND hreflang_self_ref_missing = 1`;
    case 'issues:hreflang-reciprocity-missing':
      // Page declares hreflang to N other crawled pages, but at least
      // one of those pages does NOT link back. Asymmetric clusters are
      // a top-3 hreflang misconfiguration in practice.
      return `is_external = 0 AND content_kind = 'html'
              AND hreflang_reciprocity_missing > 0`;
    case 'issues:hreflang-unlinked':
      // A declared alternate that no page links to: crawled (so it is in
      // scope), yet its only path in is the hreflang annotation.
      return "is_external = 0 AND content_kind = 'html' AND hreflang_unlinked > 0";
    case 'issues:orphan-page':
      return ORPHAN_PAGE_SQL;
    case 'issues:hreflang-target-issues':
      // Hreflang target resolves to a non-200 / noindex / canonical-away
      // page. Aggregated: any kind of broken target trips this filter.
      return `is_external = 0 AND content_kind = 'html'
              AND hreflang_target_issues > 0`;
    case 'issues:crawled-not-in-sitemap':
      // Indexable HTML 2xx URLs the crawl found that are NOT listed in
      // any of the discovered sitemaps. Strong orphan-from-sitemap
      // candidate — Google may not crawl them on its sitemap pass.
      return `is_external = 0 AND content_kind = 'html'
              AND status_code >= 200 AND status_code < 300
              AND indexability = 'indexable'
              AND NOT EXISTS (SELECT 1 FROM sitemap_urls s WHERE s.url = urls.url)`;
    case 'issues:redirect-in-sitemap':
      // Sitemap entries that resolve to a redirect (3xx). Sitemap should
      // declare the canonical URL, not redirect sources — Google flags
      // this as a sitemap-quality signal in Search Console.
      return `is_external = 0
              AND status_code >= 300 AND status_code < 400
              AND EXISTS (SELECT 1 FROM sitemap_urls s WHERE s.url = urls.url)`;
    case 'issues:h1-empty':
      // Document has at least one <h1> tag but its text content is empty —
      // distinct from h1-missing (no <h1> at all). Common with image-only
      // headers + missing alt.
      return `is_external = 0 AND content_kind = 'html'
              AND h1_count > 0 AND (h1 IS NULL OR h1 = '')`;
    case 'issues:h1-too-long':
      // 70 chars matches Screaming Frog's default H1 length warn.
      return "is_external = 0 AND content_kind = 'html' AND h1_length > 70";
    case 'issues:title-multiple':
      // More than one <title> tag — spec says exactly one in <head>.
      // Browsers pick the first; SEO tools' behaviour varies.
      return "is_external = 0 AND content_kind = 'html' AND title_count > 1";
    case 'issues:url-fragment':
      // A `#` in the URL means the crawler reached a fragment that wasn't
      // stripped earlier (URL normaliser usually does, but List-mode +
      // some redirect chains can leave it).
      return "is_external = 0 AND content_kind = 'html' AND INSTR(url, '#') > 0";
    case 'issues:url-spaces':
      // Literal space or `%20` in URL — encoding bug, often from CMS that
      // produced filenames with spaces.
      return "is_external = 0 AND content_kind = 'html' AND (INSTR(url, ' ') > 0 OR INSTR(url, '%20') > 0)";
    case 'issues:url-malformed':
      // Computed by `isUrlMalformed` at upsert time. Captures the
      // ambiguities the URL parser tolerates but middleware diverges on:
      // multiple `?`/`#`, control chars, unescaped reserved chars,
      // double-encoding sequences (`%2520` etc).
      return "is_external = 0 AND content_kind = 'html' AND url_malformed = 1";
    case 'issues:crawl-trap':
      // Classified by `detectUrlTrap` at upsert time: faceted navigation
      // (query-param count over the cap), a session-ID parameter, a
      // calendar date navigator, or a repeated path segment. These URL
      // spaces are unbounded, so they burn crawl budget on near-identical
      // pages. Reported rather than blocked — legitimate archive and
      // filter pages have the same shape — except the repeated-segment
      // loop, which the crawler drops at enqueue.
      return `is_external = 0 AND content_kind = 'html'
              AND url_trap IS NOT NULL AND url_trap != ''`;
    case 'issues:image-empty-alt':
      // alt="" specifically. Decorative images use this intentionally, but
      // many sites apply it to content images by mistake.
      return "is_external = 0 AND content_kind = 'html' AND images_empty_alt > 0";
    case 'issues:link-empty-href':
      // `<a href="">` — a link to nowhere (resolves to the page itself).
      return "is_external = 0 AND content_kind = 'html' AND empty_href_count > 0";
    case 'issues:image-missing-title':
      // Pages using at least one `<img>` without a title attribute (the
      // Images tab lists the individual uses).
      return `is_external = 0 AND content_kind = 'html'
              AND id IN (SELECT from_url_id FROM image_usages
                          WHERE has_title = 0 AND is_variant = 0)`;
    case 'issues:image-duplicate-alt':
      // Pages using at least one image whose alt text a different image
      // also carries (the Images tab lists the individual uses). Without
      // a clause the bulk export wrote every URL into
      // image-duplicate-alt.csv and query_urls could not filter by it.
      return `is_external = 0 AND content_kind = 'html'
              AND id IN (SELECT iu.from_url_id FROM image_usages iu
                          WHERE ${USAGE_DUPLICATE_ALT_PREDICATE})`;
    case 'issues:hreflang-self-only':
      // Every hreflang annotation on the page is the page itself.
      return "is_external = 0 AND content_kind = 'html' AND hreflang_self_only = 1";
    case 'issues:hreflang-lang-mismatch':
      // Self-referencing hreflang language ≠ html[lang].
      return "is_external = 0 AND content_kind = 'html' AND hreflang_lang_mismatch = 1";
    case 'issues:link-empty-anchor':
      // Internal links whose anchor has no usable text or alt — Lighthouse
      // a11y "links must have discernible names".
      return "is_external = 0 AND content_kind = 'html' AND empty_anchor_count > 0";
    case 'issues:apple-touch-icon-missing':
      return `is_external = 0 AND content_kind = 'html'
              AND status_code >= 200 AND status_code < 300
              AND (apple_touch_icon IS NULL OR apple_touch_icon = '')`;
    case 'issues:manifest-missing':
      return `is_external = 0 AND content_kind = 'html'
              AND status_code >= 200 AND status_code < 300
              AND (manifest_url IS NULL OR manifest_url = '')`;
    case 'issues:feed-missing':
      // Informational — only useful on sites that publish content; we
      // surface it but don't put it in default sidebar.
      return `is_external = 0 AND content_kind = 'html'
              AND status_code >= 200 AND status_code < 300
              AND (feed_url IS NULL OR feed_url = '')`;
    case 'issues:title-pixel-width-too-long':
      // Google truncates SERP title at ~600px (Arial 18px). Below that the
      // full title shows; above it the trailing characters become "...".
      // 600px ≈ 60 chars of average mix, but heavy uppercase or wide
      // letters (M, W, …) can hit 600px well before that.
      return `is_external = 0 AND content_kind = 'html'
              AND title_pixel_width > 600`;
    case 'issues:meta-pixel-width-too-long':
      // Meta description truncation point on desktop SERP is ~990px and on
      // mobile ~990px-ish. We use 990px as the ceiling — same threshold
      // applied across viewports keeps the issue check predictable.
      return `is_external = 0 AND content_kind = 'html'
              AND meta_pixel_width > 990`;
    case 'issues:insecure-form-action':
      // HTTPS page submitting form data over plain HTTP. Browsers warn
      // ("Not Secure" interstitial) on submit; one of the highest-ROI
      // findings to fix on a transition-to-HTTPS site.
      return `is_external = 0 AND content_kind = 'html'
              AND url LIKE 'https://%' AND insecure_form_action_count > 0`;
    case 'issues:missing-sri':
      // Third-party `<script>` / `<link rel=stylesheet>` without an
      // `integrity` attribute. Mostly informational — a defence-in-depth
      // recommendation rather than a hard requirement.
      return `is_external = 0 AND content_kind = 'html'
              AND missing_sri_count > 0`;
    case 'issues:ttfb-slow':
      // TTFB > 600 ms is the Core Web Vitals "needs improvement" boundary
      // (Google CrUX). Crawls measure ttfb_ms as request → headers, so
      // it's not exactly equivalent to a real-user RTT but tracks closely.
      return `is_external = 0 AND content_kind = 'html' AND ttfb_ms IS NOT NULL AND ttfb_ms > 600`;
    case 'issues:ttfb-very-slow':
      // > 1.8 s is the CrUX "poor" boundary.
      return `is_external = 0 AND content_kind = 'html' AND ttfb_ms IS NOT NULL AND ttfb_ms > 1800`;
    case 'issues:cookie-no-secure':
      // At least one Set-Cookie missing the `Secure` flag — over HTTPS
      // this lets a downgrade-attack snoop the cookie.
      return `is_external = 0 AND content_kind = 'html' AND cookies_insecure > 0 AND url LIKE 'https://%'`;
    case 'issues:cookie-no-httponly':
      // Missing HttpOnly — JS can read the cookie, expanding the XSS blast
      // radius. Session cookies should always be HttpOnly.
      return `is_external = 0 AND content_kind = 'html' AND cookies_no_httponly > 0`;
    case 'issues:cookie-no-samesite':
      // Missing SameSite — Chrome treats absent as `Lax` since 80, but
      // explicit declaration is recommended for cross-browser parity.
      return `is_external = 0 AND content_kind = 'html' AND cookies_no_samesite > 0`;
    case 'issues:query-string-too-long':
      // Long query strings indicate session-id explosion or faceted-nav
      // gone wrong; >100 chars is a practical Screaming-Frog warn.
      return `is_external = 0 AND content_kind = 'html' AND query_string_length > 100`;
    case 'issues:folder-depth-too-deep':
      // Path-segment depth beyond the conservative SF threshold of 4
      // hides content from Googlebot's link-graph crawl heuristics.
      return `is_external = 0 AND content_kind = 'html' AND folder_depth > 4`;
    case 'issues:http2-not-supported':
      // Origin negotiated HTTP/1.1 over TLS ALPN, or is plain HTTP.
      // Informational — modern browsers still work fine, but HTTP/2 is
      // a free CWV win on multi-resource pages.
      return `is_external = 0 AND content_kind = 'html'
              AND http_protocol = 'http/1.1'`;
    case 'issues:http3-not-supported':
      // Origin does not advertise HTTP/3 via Alt-Svc (http_protocol is
      // 'h2' or 'http/1.1', not 'h3'). Informational — HTTP/3 (QUIC) cuts
      // connection-setup latency, but adoption is still partial.
      return `is_external = 0 AND content_kind = 'html'
              AND http_protocol IS NOT NULL AND http_protocol != 'h3'`;
    case 'issues:severity-critical':
    case 'issues:severity-warning':
    case 'issues:severity-info': {
      // V2 Faz 15 — virtual severity rollup: OR-compose the WHERE clauses
      // of every issue category mapped to this tier in ISSUE_SEVERITY, so
      // a single category yields the deduped set of URLs flagged by any
      // issue of that severity. Members whose clause is null (none) are
      // skipped; an empty tier matches nothing rather than everything.
      const tier =
        cat === 'issues:severity-critical'
          ? 'critical'
          : cat === 'issues:severity-warning'
            ? 'warning'
            : 'info';
      const clauses = issueCategoriesBySeverity(tier, severityOverrides)
        .filter((c) => !disabledIssues?.has(c))
        .map((c) => categoryWhereClause(c, disabledIssues))
        .filter((c): c is string => c !== null)
        .map((c) => `(${c})`);
      return clauses.length > 0 ? clauses.join(' OR ') : '1 = 0';
    }
    case 'issues:render-blocking':
      // 5+ render-blocking head resources is the SF threshold — every one
      // delays first-paint until fetched + parsed. Lighthouse flags this
      // as the top LCP optimisation lever for content-heavy pages.
      return `is_external = 0 AND content_kind = 'html'
              AND render_blocking_count > 5`;
    case 'issues:keepalive-disabled':
      // Server explicitly closed the connection. -1 sentinel = no signal,
      // 0 = Connection: close seen, 1 = keep-alive (or implicit). Only
      // flag when we have a positive signal of `close`.
      return `is_external = 0 AND content_kind = 'html' AND keep_alive = 0`;
    case 'issues:title-placeholder':
      // Common CMS placeholders: "Untitled", "Default Title", "New Page",
      // "Home" / "Page N". Catches default theme/template values that
      // never got customised — major SEO own-goal because every page
      // shares the same dead-on-arrival SERP snippet.
      return `is_external = 0 AND content_kind = 'html'
              AND title IS NOT NULL AND title != ''
              AND (
                LOWER(title) IN ('untitled', 'untitled document', 'default title',
                                  'new page', 'page', 'home', 'index', 'document',
                                  'welcome', 'untitled-1', 'untitled 1', 'home page')
                OR LOWER(title) GLOB 'page [0-9]*'
                OR LOWER(title) LIKE 'untitled%'
              )`;
    case 'issues:analytics-missing':
      // Indexable HTML pages with no detected tracker. Useful as an audit
      // safety-net — a marketing/content page silently shipping without
      // analytics is invisible to attribution. Skipped for non-indexable
      // pages because robots.txt-blocked / noindex pages shouldn't count.
      return `is_external = 0 AND content_kind = 'html'
              AND status_code BETWEEN 200 AND 299
              AND indexability = 'indexable'
              AND (analytics_trackers IS NULL OR analytics_trackers = '[]' OR analytics_trackers = '')`;
    case 'issues:analytics-multiple-ga4':
      // Multiple `Google Analytics 4` entries imply mis-installed GA
      // (Tag Manager + hardcoded gtag, or two property IDs). The pattern
      // ".*?\"name\":\"Google Analytics 4\".*?\"name\":\"Google Analytics 4\""
      // is awkward in SQL, so we use a position-based check.
      return `is_external = 0 AND content_kind = 'html' AND analytics_trackers IS NOT NULL
              AND (
                LENGTH(analytics_trackers) - LENGTH(REPLACE(analytics_trackers, '"name":"Google Analytics 4"', ''))
              ) / LENGTH('"name":"Google Analytics 4"') > 1`;
    case 'issues:analytics-ua-legacy':
      // Universal Analytics (UA-XXXXX-Y) was sunset 2023-07-01. Any page
      // still loading it is gathering no data — pure dead weight.
      return `is_external = 0 AND content_kind = 'html' AND analytics_trackers IS NOT NULL
              AND analytics_trackers LIKE '%"name":"Google Analytics (UA)"%'`;
    case 'issues:analytics-pixel-without-policy':
      // Tracking pixels (FB / TikTok / Pinterest / LinkedIn) that share
      // PII with third parties should be paired with a Permissions-Policy
      // declaring the feature scope. Surfacing pages with pixels but no
      // Permissions-Policy header helps GDPR / privacy audits.
      return `is_external = 0 AND content_kind = 'html'
              AND analytics_trackers IS NOT NULL
              AND (analytics_trackers LIKE '%"Facebook Pixel"%'
                OR analytics_trackers LIKE '%"TikTok Pixel"%'
                OR analytics_trackers LIKE '%"Pinterest Tag"%'
                OR analytics_trackers LIKE '%"LinkedIn Insight Tag"%')
              AND (permissions_policy IS NULL OR permissions_policy = '')`;
    case 'issues:ssl-cert-expired':
      // HTTPS pages whose host's certificate is past `valid_to`. The
      // host is parsed inline from the URL because storing it as a column
      // would balloon the row count for an aggregation we run rarely.
      return `is_external = 0 AND content_kind = 'html' AND url LIKE 'https://%'
              AND EXISTS (
                SELECT 1 FROM host_certs hc
                 WHERE hc.host = LOWER(SUBSTR(urls.url, 9, INSTR(SUBSTR(urls.url, 9), '/') - 1))
                   AND hc.days_until_expiry IS NOT NULL
                   AND hc.days_until_expiry < 0
              )`;
    case 'issues:ssl-cert-expiring-soon':
      // 30-day warning window — matches Let's Encrypt's reminder cadence
      // and the Mozilla Observatory's "expiring soon" threshold.
      return `is_external = 0 AND content_kind = 'html' AND url LIKE 'https://%'
              AND EXISTS (
                SELECT 1 FROM host_certs hc
                 WHERE hc.host = LOWER(SUBSTR(urls.url, 9, INSTR(SUBSTR(urls.url, 9), '/') - 1))
                   AND hc.days_until_expiry IS NOT NULL
                   AND hc.days_until_expiry >= 0
                   AND hc.days_until_expiry <= 30
              )`;
    case 'issues:ssl-protocol-old':
      // TLSv1.0 / TLSv1.1 are deprecated by all major browsers (2020).
      // Sites that still accept them fail PCI-DSS and many corporate
      // proxies block them.
      return `is_external = 0 AND content_kind = 'html' AND url LIKE 'https://%'
              AND EXISTS (
                SELECT 1 FROM host_certs hc
                 WHERE hc.host = LOWER(SUBSTR(urls.url, 9, INSTR(SUBSTR(urls.url, 9), '/') - 1))
                   AND ${SSL_PROTOCOL_OLD_PREDICATE}
              )`;
    case 'issues:ssl-signature-weak':
      // SHA-1 / MD5 signature algorithms are cryptographically broken
      // for cert chains. Browsers stopped accepting SHA-1 in 2017 but
      // self-signed / internal certs sometimes still use it.
      return `is_external = 0 AND content_kind = 'html' AND url LIKE 'https://%'
              AND EXISTS (
                SELECT 1 FROM host_certs hc
                 WHERE hc.host = LOWER(SUBSTR(urls.url, 9, INSTR(SUBSTR(urls.url, 9), '/') - 1))
                   AND hc.signature_algorithm IS NOT NULL
                   AND (
                     LOWER(hc.signature_algorithm) LIKE '%sha1%'
                     OR LOWER(hc.signature_algorithm) LIKE '%md5%'
                   )
              )`;
    case 'issues:hsts-no-preload':
      // HSTS preload (https://hstspreload.org) requires the `preload`
      // directive be present in the header. Pages with HSTS-but-no-
      // preload aren't eligible for the preload list and therefore can
      // still be MITM'd on first visit.
      return `is_external = 0 AND url LIKE 'https://%'
              AND content_kind = 'html'
              AND hsts IS NOT NULL AND hsts != ''
              AND LOWER(hsts) NOT LIKE '%preload%'`;
    case 'issues:hsts-max-age-short':
      // HSTS preload submission requires `max-age >= 31536000` (1 year).
      // Lower values protect the user's *current* session but never
      // graduate the host onto the preload list, leaving it exposed.
      // We extract the digits with SQLite string ops — if no max-age
      // value is found at all, the regex fallback (`0`) trips the check.
      return `is_external = 0 AND url LIKE 'https://%'
              AND content_kind = 'html'
              AND hsts IS NOT NULL AND hsts != ''
              AND CAST(
                TRIM(
                  SUBSTR(
                    LOWER(hsts),
                    INSTR(LOWER(hsts), 'max-age=') + 8,
                    CASE
                      WHEN INSTR(SUBSTR(LOWER(hsts), INSTR(LOWER(hsts), 'max-age=') + 8), ';') > 0
                        THEN INSTR(SUBSTR(LOWER(hsts), INSTR(LOWER(hsts), 'max-age=') + 8), ';') - 1
                      ELSE LENGTH(hsts)
                    END
                  )
                ) AS INTEGER
              ) < 31536000`;
    case 'issues:hsts-no-includesubdomains':
      // Without `includeSubDomains`, an attacker can MITM a forgotten
      // subdomain (`http://old.example.com`) and bypass HSTS for the apex.
      return `is_external = 0 AND url LIKE 'https://%'
              AND content_kind = 'html'
              AND hsts IS NOT NULL AND hsts != ''
              AND LOWER(hsts) NOT LIKE '%includesubdomains%'`;
    case 'issues:form-input-unlabeled':
      // Pages with at least one form input that has no accessible name
      // (no <label>, no aria-label, no title). WCAG 1.3.1 / 4.1.2 fail.
      return `is_external = 0 AND content_kind = 'html'
              AND form_input_unlabeled > 0`;
    case 'issues:images-no-lazy-loading':
      // Pages with ≥5 images but lazy-loading adoption < 50%. The 5-image
      // floor avoids flagging hero-only pages where lazy-loading the LCP
      // image would actually hurt performance.
      return `is_external = 0 AND content_kind = 'html'
              AND images_count >= 5
              AND (images_lazy * 2) < images_count`;
    case 'issues:images-no-responsive':
      // Pages with ≥5 images but `srcset`/`<picture>` adoption < 50%.
      // Same 5-image floor as the lazy-loading rule — single-image hero
      // pages legitimately ship a fixed-size art-directed image without
      // a responsive variant set.
      return `is_external = 0 AND content_kind = 'html'
              AND images_count >= 5
              AND (images_responsive * 2) < images_count`;
    case 'issues:landmark-main-missing':
      // WCAG 1.3.1 — indexable HTML 2xx page with no `<main>` element
      // and no `role="main"`. Screen-reader users can't skip past the
      // repeated nav / header without a main landmark.
      return `is_external = 0 AND content_kind = 'html'
              AND status_code >= 200 AND status_code < 300
              AND indexability = 'indexable'
              AND landmark_main = 0`;
    case 'issues:skip-link-missing':
      // WCAG 2.4.1 (bypass blocks) — indexable HTML 2xx page whose
      // first focusable in-page anchor is not a recognised skip link
      // (`#main` / `#content` / `#skip…`).
      return `is_external = 0 AND content_kind = 'html'
              AND status_code >= 200 AND status_code < 300
              AND indexability = 'indexable'
              AND skip_link_present = 0`;
    case 'issues:aria-invalid-role':
      // Page has at least one element with a `role="…"` value where
      // every space-separated token is outside the WAI-ARIA taxonomy.
      // Catches typos like `buttn`, `navagation`, and made-up roles.
      return `is_external = 0 AND content_kind = 'html'
              AND aria_invalid_roles > 0`;
    case 'issues:page-too-large-critical':
      // Response body exceeds 3 MB. Page-weight critical tier (the
      // existing >1 MB warning catches the inflection; >3 MB is well
      // past mobile-bandwidth budgets and almost always indicates
      // unbundled media or unminified bundles.)
      return `is_external = 0 AND content_kind = 'html'
              AND content_length > 3145728`;
    case 'issues:pagination-canonical-conflict':
      // Page declares `<link rel="next">` or `rel="prev">` AND a
      // non-self canonical. Search engines see contradictory signals:
      // pagination says "this is part of a series", canonical says
      // "this is a duplicate of a different page". Pick one.
      return `is_external = 0 AND content_kind = 'html'
              AND ((pagination_next IS NOT NULL AND pagination_next != '')
                OR (pagination_prev IS NOT NULL AND pagination_prev != ''))
              AND canonical IS NOT NULL AND canonical != ''
              AND ${CANONICAL_CMP} != url`;
    case 'issues:schema-duplicate-id':
      // Page has at least one `@id` appearing in two or more JSON-LD
      // entities. Two entities sharing an `@id` collide in Google's
      // knowledge graph; almost always a copy-paste CMS bug.
      return `is_external = 0 AND content_kind = 'html'
              AND schema_duplicate_ids > 0`;
    case 'issues:schema-unknown-type':
      // Page has at least one `@type` whose shape is malformed
      // (empty / whitespace inside / lowercase first letter / non
      // [A-Za-z0-9_] characters). Catches typos like `"product"` or
      // `"News Article"` without us shipping the full Schema.org
      // taxonomy.
      return `is_external = 0 AND content_kind = 'html'
              AND schema_unknown_types > 0`;
    case 'issues:schema-missing-required':
      // Page has at least one JSON-LD node whose `@type` is one of
      // the Google-documented high-traffic types (Article / Product
      // / Recipe / Event / FAQPage / HowTo / BreadcrumbList /
      // Organization / VideoObject) and which is missing one or
      // more required properties.
      return `is_external = 0 AND content_kind = 'html'
              AND schema_missing_required > 0`;
    case 'issues:schema-missing-recommended':
      // Page has at least one JSON-LD node that satisfies its required
      // props but omits one or more of the type's Google-recommended
      // properties (e.g. an Article without author/dateModified, a
      // Product without aggregateRating/review). Warning-level — the
      // markup is valid but not eligible for richer result features.
      return `is_external = 0 AND content_kind = 'html'
              AND schema_missing_recommended > 0`;
    case 'issues:page-empty':
      // 2xx HTML pages with effectively no body content. Sometimes a 404
      // template renders 200 OK with a blank page, sometimes a publishing
      // workflow leaves an unfinished draft accessible. Either way it's
      // wasted crawl budget and a thin-content signal.
      return `is_external = 0 AND content_kind = 'html'
              AND status_code BETWEEN 200 AND 299
              AND indexability = 'indexable'
              AND word_count IS NOT NULL
              AND word_count < 30`;
    case 'issues:og-image-not-absolute':
      // OpenGraph requires absolute URLs for og:image. Relative paths
      // simply don't render in Facebook / LinkedIn share cards.
      return `is_external = 0 AND content_kind = 'html'
              AND og_image IS NOT NULL AND og_image != ''
              AND og_image NOT LIKE 'http://%'
              AND og_image NOT LIKE 'https://%'`;
    case 'issues:twitter-image-not-absolute':
      // Twitter (X) similarly requires absolute URLs for twitter:image.
      return `is_external = 0 AND content_kind = 'html'
              AND twitter_image IS NOT NULL AND twitter_image != ''
              AND twitter_image NOT LIKE 'http://%'
              AND twitter_image NOT LIKE 'https://%'`;
    case 'issues:canonical-not-absolute':
      // Google recommends absolute canonical URLs (rfc 5988). Relative
      // canonicals work but are easy to break with subdirectory moves
      // and confuse crawlers running the page in detached/AMP contexts.
      return `is_external = 0 AND content_kind = 'html'
              AND canonical IS NOT NULL AND canonical != ''
              AND canonical NOT LIKE 'http://%'
              AND canonical NOT LIKE 'https://%'`;
    case 'issues:description-equals-title':
      // Meta description duplicates the title verbatim — lazy SEO that
      // wastes the second SERP signal a page gets to influence CTR.
      return `is_external = 0 AND content_kind = 'html'
              AND title IS NOT NULL AND title != ''
              AND meta_description IS NOT NULL AND meta_description != ''
              AND TRIM(LOWER(title)) = TRIM(LOWER(meta_description))`;
    case 'issues:title-single-word':
      // Single-token titles ("Home", "Blog", "Products") are almost
      // always too generic to rank — and split between this filter and
      // `title-placeholder` so users can review separately.
      return `is_external = 0 AND content_kind = 'html'
              AND title IS NOT NULL AND title != ''
              AND TRIM(title) NOT LIKE '% %'`;
    case 'issues:outlinks-zero':
      // Indexable HTML pages with zero outlinks are dead-end leaves —
      // bad for crawl flow, internal-link equity distribution, and the
      // user's path through the site.
      return `is_external = 0 AND content_kind = 'html'
              AND status_code BETWEEN 200 AND 299
              AND indexability = 'indexable'
              AND outlinks = 0`;
    case 'issues:h1-equals-title':
      // Title and H1 are *almost* always supposed to differ —
      // duplicating one as the other wastes the second relevance
      // signal Google reads from a page. Common when the CMS
      // auto-fills both from the same field.
      return `is_external = 0 AND content_kind = 'html'
              AND title IS NOT NULL AND title != ''
              AND h1 IS NOT NULL AND h1 != ''
              AND TRIM(LOWER(title)) = TRIM(LOWER(h1))`;
    case 'issues:dead-external-domain':
    case 'issues:duplicate-url-post-norm':
    case 'issues:canonical-chain-multi-hop':
    case 'issues:anchor-text-too-long':
    case 'issues:anchor-text-generic':
    case 'issues:target-blank-no-noopener':
    case 'issues:external-links-too-many':
    case 'issues:internal-link-to-redirect':
    case 'issues:image-broken-src':
    case 'issues:image-slow-loading':
    case 'issues:image-too-large':
    case 'issues:og-image-too-large':
    case 'issues:twitter-image-too-large':
    case 'issues:og-image-not-200':
    case 'issues:twitter-image-not-200':
      // These three are materialised into `urls_issues` by the issue
      // recompute (EXPENSIVE_ISSUE_DEFINITIONS, every 30 s mid-crawl and
      // once more post-crawl), and the sidebar count already reads that
      // table via `getIssueCounts`. The list filter carried its own
      // inline copy of each predicate — the pre-rewrite O(n²) self-join
      // in the duplicate case — so one sidebar click ran a 150 s query
      // (23k URLs) against a 30 s reader timeout, and the abandoned
      // query then held a reader worker for minutes, timing out every
      // filter clicked after it. Count and list now come from the same
      // rows, in one indexed lookup.
      return `id IN (SELECT url_id FROM urls_issues WHERE issue_key = '${cat}')`;
    case 'issues:description-equals-h1':
      // Meta description verbatim duplicates the H1 — same lazy
      // copy-paste pattern as `description-equals-title` but coming
      // from a different copy direction (CMS auto-fills meta from H1
      // when title is intentionally different).
      return `is_external = 0 AND content_kind = 'html'
              AND meta_description IS NOT NULL AND meta_description != ''
              AND h1 IS NOT NULL AND h1 != ''
              AND TRIM(LOWER(meta_description)) = TRIM(LOWER(h1))`;
    case 'issues:js-only-navigation':
      // Page has ≥1 `<a>` that's clickable but not crawlable:
      //   - `<a onclick="…">`        (no href at all)
      //   - `<a href="javascript:…">`
      //   - `<a href="#" onclick="…">`
      // Bots can't follow these so any nav that depends on them is
      // invisible; counted at parse time into js_only_links_count.
      return `is_external = 0 AND content_kind = 'html'
              AND js_only_links_count > 0`;
    case 'issues:text-code-ratio-low':
      // Visible-text bytes < 10% of total HTML bytes. Almost always a
      // template-heavy / SPA shell that ships markup but no content.
      // 10% is the conventional Screaming Frog threshold; tunable if
      // a per-project setting is added later.
      return `is_external = 0 AND content_kind = 'html'
              AND text_code_ratio IS NOT NULL
              AND text_code_ratio < 10`;
    case 'issues:flesch-very-difficult':
      // Flesch Reading Ease < 30 — academic / "very difficult" prose,
      // hard for the general audience. Hemingway/Yoast threshold.
      return `is_external = 0 AND content_kind = 'html'
              AND flesch_reading_ease IS NOT NULL
              AND flesch_reading_ease < 30`;
    case 'issues:gunning-fog-very-high':
      // Gunning Fog Index > 17 — beyond college-graduate reading level.
      // Long sentences with dense vocabulary; readers will bounce.
      return `is_external = 0 AND content_kind = 'html'
              AND gunning_fog_index IS NOT NULL
              AND gunning_fog_index > 17`;
    case 'issues:cors-wildcard-with-credentials':
      // `Access-Control-Allow-Origin: *` paired with
      // `Access-Control-Allow-Credentials: true`. Browsers reject this
      // combination per the Fetch spec, so credentialed cross-origin
      // requests fail. A broken config, not a credential leak.
      return `is_external = 0 AND content_kind = 'html'
              AND TRIM(cors_allow_origin) = '*'
              AND cors_allow_credentials = 1`;
    case 'issues:cors-wildcard-origin':
      // `Access-Control-Allow-Origin: *` without credentials. Not always
      // wrong (public APIs do this) but worth reviewing on production
      // HTML so an audit can confirm intent.
      return `is_external = 0 AND content_kind = 'html'
              AND TRIM(cors_allow_origin) = '*'
              AND cors_allow_credentials != 1`;
    case 'issues:http-not-https':
      // Internal URL still served over plain HTTP. Modern Google ranks
      // HTTPS as a positive signal and Chrome marks HTTP pages as "Not
      // Secure". Excludes the localhost / 127.0.0.1 / .local hosts a
      // user might legitimately crawl over HTTP for local dev work.
      return `is_external = 0 AND content_kind = 'html'
              AND url LIKE 'http://%'
              AND url NOT LIKE 'http://localhost%'
              AND url NOT LIKE 'http://127.0.0.1%'
              AND url NOT LIKE 'http://%.local/%'
              AND url NOT LIKE 'http://%.local'`;
    case 'issues:mixed-content-active':
      // Active mixed content: HTTPS page references HTTP script /
      // iframe / object / embed / stylesheet. Browsers BLOCK these so
      // the page silently misses functionality the user can't see.
      return `is_external = 0 AND content_kind = 'html'
              AND url LIKE 'https://%' AND mixed_content_active > 0`;
    case 'issues:mixed-content-passive':
      // Passive mixed content: HTTPS page references HTTP img / video /
      // audio / source. Browser warns "Not Secure" but renders.
      return `is_external = 0 AND content_kind = 'html'
              AND url LIKE 'https://%' AND mixed_content_passive > 0`;
    case 'issues:render-blocking-critical':
      // Tier above the existing "Render-Blocking Head (>5)" issue.
      // 20+ blocking head resources is almost universally third-party
      // bloat (analytics/tag managers/A-B test loaders) and a top-3
      // cause of slow LCP on any modern site audit.
      return `is_external = 0 AND content_kind = 'html'
              AND render_blocking_count > 20`;
    case 'issues:og-image-wrong-aspect':
      // og:image dimensions that won't render as a proper Facebook /
      // LinkedIn share card. Probed by the post-crawl social-image pass
      // (width > 0 = decoded). Flags too-small images (< 200 px either
      // side — share renderers drop them) and aspect ratios far from the
      // recommended 1.91:1 (1200×630). The 1.5–2.3 band keeps the
      // canonical 1.91 ratio comfortably inside while catching square
      // (1.0) and portrait images that get awkwardly cropped.
      return `is_external = 0 AND content_kind = 'html'
              AND og_image IS NOT NULL AND og_image != ''
              AND og_image_width > 0 AND og_image_height > 0
              AND (
                og_image_width < 200 OR og_image_height < 200
                OR (CAST(og_image_width AS REAL) / og_image_height) NOT BETWEEN 1.5 AND 2.3
              )`;
    case 'issues:twitter-image-wrong-aspect':
      // twitter:image dimensions that don't fit the declared card type.
      // `summary_large_image` wants ~2:1 (min 300×157); `summary` and the
      // implicit default want ~1:1 (min 144×144). Probed width > 0 means
      // decoded. Card type read from twitter_card (case-insensitive).
      return `is_external = 0 AND content_kind = 'html'
              AND twitter_image IS NOT NULL AND twitter_image != ''
              AND twitter_image_width > 0 AND twitter_image_height > 0
              AND (
                (LOWER(COALESCE(twitter_card, '')) = 'summary_large_image' AND (
                   twitter_image_width < 300 OR twitter_image_height < 157
                   OR (CAST(twitter_image_width AS REAL) / twitter_image_height) NOT BETWEEN 1.7 AND 2.3))
                OR
                (LOWER(COALESCE(twitter_card, '')) != 'summary_large_image' AND (
                   twitter_image_width < 144 OR twitter_image_height < 144
                   OR (CAST(twitter_image_width AS REAL) / twitter_image_height) NOT BETWEEN 0.8 AND 1.25))
              )`;
    case 'issues:low-contrast-text':
      // Pages with at least one text element below the WCAG AA contrast
      // ratio, from the JS-render in-page audit. NULL (not audited)
      // excluded — only flag pages we actually measured.
      return `is_external = 0 AND content_kind = 'html'
              AND a11y_low_contrast IS NOT NULL AND a11y_low_contrast > 0`;
    case 'issues:focus-outline-suppressed':
      // Pages whose stylesheets remove the keyboard focus outline without
      // a compensating indicator (and no :focus-visible fallback). NULL
      // (not audited) excluded.
      return `is_external = 0 AND content_kind = 'html'
              AND a11y_focus_suppressed = 1`;
    case 'issues:font-too-small':
      // Pages with sampled text rendered below ~12px (hard to read on mobile
      // without zooming), from the JS-render in-page audit. NULL (not
      // audited) excluded — only flag pages we actually measured.
      return `is_external = 0 AND content_kind = 'html'
              AND a11y_small_font IS NOT NULL AND a11y_small_font > 0`;
    case 'issues:tap-targets-too-small':
      // Pages with interactive controls rendered below the WCAG 2.5.8
      // 24×24px minimum. NULL (not audited) excluded.
      return `is_external = 0 AND content_kind = 'html'
              AND a11y_tap_targets_small IS NOT NULL AND a11y_tap_targets_small > 0`;
    case 'issues:pagination-sequence-break':
      // Set post-crawl by `recomputePaginationSequence()` — see the
      // implementation comment there for the gap-detection algorithm
      // and the URL pattern recognisers that produce ordinals.
      return `is_external = 0 AND content_kind = 'html'
              AND pagination_sequence_break = 1`;
    case 'issues:links-per-page-too-many':
      // Total outgoing links (internal + external, deduplicated) > 100.
      // Distinct from `external-links-too-many` which only counts the
      // external bucket — this filter trips on internal-heavy pages too
      // (mega-menus, sitemap-style hub pages) which Google's PageRank
      // dilution makes equally problematic.
      return `is_external = 0 AND content_kind = 'html'
              AND outlinks > 100`;
    case 'tab:redirects':
      // Wave 4 — Redirects tab. Every internal URL whose status is 3xx
      // is a redirect hop. Each hop already has its own row in the
      // `urls` table (the crawler enqueues redirect targets so we
      // capture full chains as discrete rows), so a simple status-class
      // filter recovers the full set; the table's `redirect_target`,
      // `redirect_chain_length`, `redirect_final_url`, and
      // `redirect_loop` columns surface chain context per row.
      return `is_external = 0
              AND status_code >= 300 AND status_code < 400`;
    case 'tab:canonicals':
      // Wave 4 — Canonicals tab. Every HTML page that declares a
      // canonical (HTML link tag OR HTTP `Link: rel=canonical` header).
      // Self-referencing, cross-page, and mismatched canonicals all
      // surface here; the per-row "Canonical" + "Canonical (HTTP)"
      // columns let the user audit them visually.
      return `is_external = 0 AND content_kind = 'html'
              AND (
                (canonical IS NOT NULL AND canonical != '')
                OR (canonical_http IS NOT NULL AND canonical_http != '')
              )`;
    case 'issues:hreflang-inconsistent-lang':
      // Set post-crawl by `recomputeHreflangInconsistent()` — same `lang`
      // token mapped to two different hrefs on the same page.
      return `is_external = 0 AND content_kind = 'html'
              AND hreflang_inconsistent_lang = 1`;
    case 'issues:page-many-requests':
      // V1 Faz 2 closeout — pages whose total subresource count
      // (img + script + stylesheet + iframe + video + audio) exceeds
      // 100. High request count is a known LCP regression on slower
      // connections and a typical consequence of unbounded third-
      // party tag injection.
      return `is_external = 0 AND content_kind = 'html'
              AND subresource_request_count > 100`;
    case 'issues:over-budget':
      // V2 Faz 15 — pages flagged by the post-crawl performance-budget
      // pass. `budget_status` is a bitmask (1=response, 2=size, 4=LCP,
      // 8=CLS); >0 means at least one configured ceiling was exceeded.
      // NULL/0 (budget off, or within budget) is excluded.
      return "is_external = 0 AND content_kind = 'html' AND budget_status IS NOT NULL AND budget_status > 0";
    case 'tab:directives':
      // Wave 4 — Directives tab. Pages declaring any indexability
      // directive: meta robots, X-Robots-Tag header, robots.txt block,
      // or canonical-to-other (which acts as an indexability signal).
      // The `Meta Robots`, `X-Robots-Tag`, and `Indexability Reason`
      // columns make the active directives readable at a glance.
      return `is_external = 0 AND content_kind = 'html'
              AND (
                (meta_robots IS NOT NULL AND meta_robots != '')
                OR (x_robots_tag IS NOT NULL AND x_robots_tag != '')
                OR indexability LIKE 'non-indexable%'
              )`;
    case 'tab:pagination':
      // V1 Faz 3 — Pagination tab. Pages that declare `<link rel="next">`
      // or `<link rel="prev">`. Each row exposes the targets via the
      // existing `pagination_next` / `pagination_prev` columns plus the
      // post-crawl `pagination_sequence_break` flag.
      return `is_external = 0 AND content_kind = 'html'
              AND (
                (pagination_next IS NOT NULL AND pagination_next != '')
                OR (pagination_prev IS NOT NULL AND pagination_prev != '')
              )`;
    case 'tab:hreflang':
      // V1 Faz 3 — Hreflang tab. Every HTML page that declares at
      // least one `<link rel="alternate" hreflang>` entry. The
      // `hreflang_count` column gives an at-a-glance density.
      return `is_external = 0 AND content_kind = 'html'
              AND hreflang_count > 0`;
    case 'tab:social':
      // Social tab — every internal HTML page, so pages with no OpenGraph /
      // X card markup are listed too (that absence is the finding).
      return "is_external = 0 AND content_kind = 'html'";
    case 'tab:amp':
      // V1 Faz 3 — AMP tab. Pages that declare an `<link rel="amphtml">`
      // pointing to an AMP version. The Detail panel's "AMP HTML" field
      // exposes the resolved target URL.
      return `is_external = 0 AND content_kind = 'html'
              AND amphtml IS NOT NULL AND amphtml != ''`;
    case 'tab:structured-data':
      // V1 Faz 3 — Structured Data tab. Pages with at least one
      // JSON-LD block, microdata `[itemscope]`, or RDFa attribute.
      // Rolls JSON-LD + microdata + RDFa together so the user sees
      // the full structured-data corpus regardless of format.
      return `is_external = 0 AND content_kind = 'html'
              AND (
                schema_block_count > 0
                OR microdata_count > 0
                OR rdfa_count > 0
              )`;
    case 'tab:meta-refresh':
      // V1 Faz 3 — Meta Refresh tab. Pages that ship a
      // `<meta http-equiv="refresh">` directive (whether or not it
      // also redirects). The Detail panel's "Meta Refresh" /
      // "Meta Refresh URL" rows surface delay + target.
      return `is_external = 0 AND content_kind = 'html'
              AND meta_refresh IS NOT NULL AND meta_refresh != ''`;
    case 'tab:custom-extraction':
      // V1 Faz 3 — Custom Extraction tab. Pages where at least one
      // custom-extraction rule produced a non-null result. The Detail
      // panel's "Extracted Data" sub-tab shows the full JSON map per
      // page. Content kind is not constrained: JSONPath rules (V2 Faz 6)
      // produce results on non-HTML JSON responses too.
      return `is_external = 0
              AND extraction_results IS NOT NULL
              AND extraction_results != ''
              AND extraction_results != '{}'`;
    case 'tab:custom-search':
      // V1 Faz 3 — Custom Search tab. Pages with at least one custom
      // search term hit (literal or regex). `custom_search_hits` is
      // a JSON map of `{ term: count }` — non-`{}` content means a
      // hit was recorded.
      return `is_external = 0 AND content_kind = 'html'
              AND custom_search_hits IS NOT NULL
              AND custom_search_hits != ''
              AND custom_search_hits != '{}'`;
    case 'tab:security':
      // V1 Faz 3 — Security tab. Every internal HTML page so the user
      // can audit security posture wholesale (HSTS, CSP, X-Frame-
      // Options, X-Content-Type-Options, mixed content active/passive,
      // missing-SRI, insecure form actions). The COL spec surfaces
      // these as the visible columns; the row set itself is the same
      // universe as Internal HTML.
      return `is_external = 0 AND content_kind = 'html'`;
    case 'tab:duplicates':
      // V1 Faz 3 — Duplicates tab. Pages that participate in either
      // a near-duplicate cluster (cluster_size > 1, post-crawl SimHash
      // pass) or share a content_hash with another page (exact
      // duplicate). Both signals come from the existing SimHash + FNV
      // recompute pass, no new column required.
      return `is_external = 0 AND content_kind = 'html'
              AND (
                cluster_size > 1
                OR (
                  content_hash IS NOT NULL AND content_hash != ''
                  AND content_hash IN (
                    SELECT content_hash FROM urls
                    WHERE is_external = 0 AND content_kind = 'html'
                      AND content_hash IS NOT NULL AND content_hash != ''
                    GROUP BY content_hash HAVING COUNT(*) > 1
                  )
                )
              )`;
    case 'tab:serp':
      // V1 Faz 10 — SERP tab. Indexable internal HTML 2xx pages with a
      // title so the SERP-snippet preview always has something to render.
      // Meta description is optional (Google falls back to page text), so
      // we don't require it here; the empty-state copy in the SERP card
      // makes the missing description visible.
      return `is_external = 0 AND content_kind = 'html'
              AND indexability = 'indexable'
              AND status_code >= 200 AND status_code < 300
              AND title IS NOT NULL AND title != ''`;
    default:
      return null;
  }
}

/**
 * V2 Faz 2 — raw `log_url_stats` row shape (snake_case columns). Declared
 * as a `type` (not `interface`) so it gets an implicit index signature and
 * stays assertion-compatible with node:sqlite's `Record<string, …>` rows.
 */
type LogUrlStatDbRow = {
  path: string;
  total_hits: number;
  bot_hits: number;
  googlebot_hits: number;
  bingbot_hits: number;
  yandexbot_hits: number;
  other_bot_hits: number;
  last_status: number | null;
  first_ts: number | null;
  last_ts: number | null;
};

/** Map a raw log_url_stats row to the camelCase IPC row + crawl-join flag. */
function toLogUrlStatRow(r: LogUrlStatDbRow, crawlPaths: Set<string>): LogUrlStatRow {
  return {
    path: r.path,
    totalHits: r.total_hits,
    botHits: r.bot_hits,
    googlebotHits: r.googlebot_hits,
    bingbotHits: r.bingbot_hits,
    yandexbotHits: r.yandexbot_hits,
    otherBotHits: r.other_bot_hits,
    lastStatus: r.last_status,
    lastHitAt: r.last_ts,
    inCrawl: crawlPaths.has(r.path),
  };
}

type LogThreatDbRow = {
  id: number;
  ts: number | null;
  ip: string | null;
  method: string | null;
  path: string;
  decoded: string;
  status: number | null;
  bytes: number | null;
  user_agent: string | null;
  referer: string | null;
  bot: string | null;
  category: LogThreatCategory;
  rules: string;
  score: number;
  evidence: string;
  ip_owner: string | null;
};

/** Map a raw log_threats row to the IPC row; `crawled` holds crawled
 *  internal pathnames (query stripped). */
function toLogThreatRow(r: LogThreatDbRow, crawled: Set<string>): LogThreatRow {
  const q = r.path.indexOf('?');
  const pathname = q >= 0 ? r.path.slice(0, q) : r.path;
  return {
    id: r.id,
    ts: r.ts,
    ip: r.ip,
    method: r.method,
    path: r.path,
    decoded: r.decoded,
    status: r.status,
    bytes: r.bytes,
    userAgent: r.user_agent,
    referer: r.referer,
    bot: r.bot,
    category: r.category,
    rules: r.rules.split(',').filter(Boolean),
    score: r.score,
    evidence: r.evidence,
    ipOwner: r.ip_owner,
    targetInCrawl: crawled.has(pathname),
  };
}

/** Extract `pathname + search` from a full crawl URL for log path joins. */
function urlToPath(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    return u.pathname + u.search;
  } catch {
    return null;
  }
}

/**
 * Number of `/`-delimited path segments in the URL (e.g. `/a/b/c` → 3,
 * `/` → 0). Falls back to 0 on parse errors so the column is always a
 * plain integer for simple SQL filtering / aggregation.
 */
function computeFolderDepth(rawUrl: string): number {
  try {
    const u = new URL(rawUrl);
    const path = u.pathname;
    if (!path || path === '/') return 0;
    return path.split('/').filter((s) => s.length > 0).length;
  } catch {
    return 0;
  }
}

/** Number of `?key=…&key=…` parameters in the query string. */
function computeQueryParamCount(rawUrl: string): number {
  try {
    const u = new URL(rawUrl);
    // `size` counts repeated keys the same way the old loop did.
    return u.searchParams.size;
  } catch {
    return 0;
  }
}

/**
 * The page's self-referencing hreflang (the entry whose `href` is the page
 * itself, `x-default` aside) names a different language than `html[lang]`
 * — one of the two declarations is wrong. Languages are compared on their
 * primary subtag (`en` vs `en-GB` agree); a region only counts when both
 * sides declare one (`en-GB` vs `en-US` disagree). No self entry, or no
 * `html[lang]`, means there is nothing to compare. A page listed under two
 * self entries passes when either one agrees.
 */
export function hreflangLangMismatch(
  entries: ReadonlyArray<{ lang: string; href: string }>,
  pageUrl: string,
  htmlLang: string | null,
): boolean {
  const html = parseLangTag(htmlLang ?? '');
  if (!html) return false;
  const selfLangs = entries
    .filter((e) => e.href === pageUrl && e.lang.toLowerCase() !== 'x-default')
    .map((e) => parseLangTag(e.lang))
    .filter((t): t is { lang: string; region: string | null } => t !== null);
  if (selfLangs.length === 0) return false;
  return !selfLangs.some(
    (t) =>
      t.lang === html.lang && (t.region === null || html.region === null || t.region === html.region),
  );
}

function parseLangTag(raw: string): { lang: string; region: string | null } | null {
  const parts = raw.trim().toLowerCase().replace(/_/g, '-').split('-').filter(Boolean);
  const lang = parts[0];
  if (!lang || !/^[a-z]{2,3}$/.test(lang)) return null;
  const region = parts.slice(1).find((p) => /^[a-z]{2}$|^\d{3}$/.test(p)) ?? null;
  return { lang, region };
}
