/**
 * Crawl scope. Determines which links are followed.
 *  - `subdomain`        — same registrable domain + same exact host
 *                         (default; tightest "this site" definition)
 *  - `subfolder`        — same host AND target's path starts with the
 *                         start URL's path. Use to crawl a single
 *                         section of a large site (e.g. `/blog/` only).
 *  - `all-subdomains`   — any host that shares the registrable domain
 *                         (`*.example.com` ∪ `example.com`)
 *  - `exact-url`        — only the start URL itself; no link-follow.
 *                         Equivalent to "single-page" mode.
 */
export type CrawlScope = 'subdomain' | 'subfolder' | 'all-subdomains' | 'exact-url';

/**
 * Top-level crawl mode.
 *  - `spider`  — start from `startUrl`, follow links by `scope`. Default.
 *  - `list`    — fetch every URL in `urlList` exactly once, no link follow.
 *                Used to audit a curated set of URLs (sitemap export,
 *                GSC URL inspection list, etc.).
 *  - `sitemap` — treat `startUrl` as a sitemap (or sitemap-index) URL,
 *                fetch + parse it, then crawl every `<loc>` it lists
 *                exactly once (no link follow — like `list`, but the list
 *                comes from the sitemap). The parsed entries are also
 *                written to `sitemap_urls` so orphan / sitemap reports work.
 */
export type CrawlMode = 'spider' | 'list' | 'sitemap';

export type UrlCategory =
  | 'all'
  | 'internal:all'
  | 'internal:html'
  | 'internal:js'
  | 'internal:css'
  | 'internal:image'
  | 'internal:pdf'
  | 'internal:font'
  | 'internal:other'
  | 'external:all'
  | 'external:html'
  | 'external:other'
  | 'status:blocked-robots'
  | 'status:bot-blocked'
  | 'status:no-response'
  | 'status:2xx'
  | 'status:3xx'
  | 'status:4xx'
  | 'status:5xx'
  | 'security:https'
  | 'security:http'
  | 'indexability:indexable'
  | 'indexability:non-indexable'
  | 'indexability:noindex'
  | 'indexability:canonicalised'
  | 'indexability:blocked-robots'
  | 'issues:title-missing'
  | 'issues:title-too-long'
  | 'issues:title-too-short'
  | 'issues:title-duplicate'
  | 'issues:meta-missing'
  | 'issues:meta-too-long'
  | 'issues:meta-too-short'
  | 'issues:meta-duplicate'
  | 'issues:h1-missing'
  | 'issues:h1-duplicate'
  | 'issues:h1-multiple'
  | 'issues:heading-skipped-level'
  | 'issues:multiple-canonicals'
  | 'issues:canonical-missing'
  | 'issues:canonical-self-referencing'
  | 'issues:canonical-non-self'
  | 'issues:canonical-mismatch'
  | 'issues:canonical-to-non-200'
  | 'issues:canonical-to-redirect'
  | 'issues:canonical-to-noindex'
  | 'issues:crawl-trap'
  | 'issues:canonical-conflicting'
  | 'issues:canonical-cross-domain'
  | 'issues:noindex-canonical-conflict'
  | 'issues:redirect-to-noindex'
  | 'issues:content-thin'
  | 'issues:spelling-grammar'
  | 'issues:response-slow'
  | 'issues:response-very-slow'
  | 'issues:page-large'
  | 'issues:url-too-long'
  | 'issues:url-uppercase'
  | 'issues:url-underscore'
  | 'issues:url-multiple-slashes'
  | 'issues:url-non-ascii'
  | 'issues:lang-missing'
  | 'issues:viewport-missing'
  | 'issues:mobile-parity-mismatch'
  | 'issues:content-wider-than-screen'
  | 'issues:og-missing'
  | 'issues:twitter-missing'
  | 'issues:hsts-missing'
  | 'issues:x-frame-options-missing'
  | 'issues:x-content-type-options-missing'
  | 'issues:csp-missing'
  | 'issues:structured-data-missing'
  | 'issues:structured-data-invalid'
  | 'issues:pagination-broken'
  | 'issues:hreflang-x-default-missing'
  | 'issues:mixed-content'
  | 'issues:favicon-missing'
  | 'issues:redirect-loop'
  | 'issues:redirect-canonical-chain'
  | 'issues:redirect-chain-long'
  | 'issues:redirect-self'
  | 'issues:url-many-params'
  | 'issues:compression-missing'
  | 'issues:non-indexable-in-sitemap'
  | 'issues:non-200-in-sitemap'
  | 'issues:image-missing-alt'
  | 'issues:image-empty-alt'
  | 'issues:image-missing-title'
  | 'issues:image-duplicate-alt'
  | 'issues:meta-refresh-used'
  | 'issues:charset-missing'
  | 'issues:charset-mismatch'
  | 'issues:canonical-outside-head'
  | 'issues:hreflang-outside-head'
  | 'issues:lang-content-mismatch'
  | 'issues:soft-404'
  | 'issues:redirect-chain'
  | 'issues:blocked-by-robots'
  | 'issues:noindex-js-injected'
  | 'issues:title-changed-by-js'
  | 'issues:amp-validation-errors'
  | 'issues:canonical-conflict-near-duplicate'
  | 'issues:high-boilerplate'
  | 'issues:broken-links-all'
  | 'issues:broken-links-internal'
  | 'issues:broken-links-external'
  | 'issues:near-duplicate'
  | 'issues:duplicate-content-exact'
  | 'issues:hreflang-invalid-code'
  | 'issues:hreflang-self-ref-missing'
  | 'issues:hreflang-self-only'
  | 'issues:hreflang-lang-mismatch'
  | 'issues:hreflang-reciprocity-missing'
  | 'issues:hreflang-target-issues'
  | 'issues:hreflang-unlinked'
  | 'issues:orphan-page'
  | 'issues:crawled-not-in-sitemap'
  | 'issues:redirect-in-sitemap'
  | 'issues:h1-empty'
  | 'issues:h1-too-long'
  | 'issues:title-multiple'
  | 'issues:url-fragment'
  | 'issues:url-spaces'
  | 'issues:url-malformed'
  | 'issues:link-empty-anchor'
  | 'issues:link-empty-href'
  | 'issues:apple-touch-icon-missing'
  | 'issues:manifest-missing'
  | 'issues:feed-missing'
  | 'issues:title-pixel-width-too-long'
  | 'issues:meta-pixel-width-too-long'
  | 'issues:insecure-form-action'
  | 'issues:missing-sri'
  | 'issues:ttfb-slow'
  | 'issues:ttfb-very-slow'
  | 'issues:cookie-no-secure'
  | 'issues:cookie-no-httponly'
  | 'issues:cookie-no-samesite'
  | 'issues:query-string-too-long'
  | 'issues:folder-depth-too-deep'
  | 'issues:http2-not-supported'
  | 'issues:render-blocking'
  | 'issues:keepalive-disabled'
  | 'issues:title-placeholder'
  | 'issues:analytics-missing'
  | 'issues:analytics-multiple-ga4'
  | 'issues:analytics-ua-legacy'
  | 'issues:analytics-pixel-without-policy'
  | 'issues:image-too-large'
  | 'issues:ssl-cert-expired'
  | 'issues:ssl-cert-expiring-soon'
  | 'issues:ssl-protocol-old'
  | 'issues:ssl-signature-weak'
  | 'issues:hsts-no-preload'
  | 'issues:hsts-max-age-short'
  | 'issues:hsts-no-includesubdomains'
  | 'issues:anchor-text-too-long'
  | 'issues:anchor-text-generic'
  | 'issues:form-input-unlabeled'
  | 'issues:images-no-lazy-loading'
  | 'issues:images-no-responsive'
  | 'issues:image-broken-src'
  | 'issues:landmark-main-missing'
  | 'issues:skip-link-missing'
  | 'issues:aria-invalid-role'
  | 'issues:page-too-large-critical'
  | 'issues:pagination-canonical-conflict'
  | 'issues:schema-duplicate-id'
  | 'issues:schema-unknown-type'
  | 'issues:schema-missing-required'
  | 'issues:schema-missing-recommended'
  | 'issues:target-blank-no-noopener'
  | 'issues:page-empty'
  | 'issues:og-image-not-absolute'
  | 'issues:twitter-image-not-absolute'
  | 'issues:canonical-not-absolute'
  | 'issues:description-equals-title'
  | 'issues:title-single-word'
  | 'issues:external-links-too-many'
  | 'issues:outlinks-zero'
  | 'issues:internal-link-to-redirect'
  | 'issues:h1-equals-title'
  | 'issues:dead-external-domain'
  | 'issues:duplicate-url-post-norm'
  | 'issues:canonical-chain-multi-hop'
  | 'issues:image-slow-loading'
  | 'issues:description-equals-h1'
  | 'issues:js-only-navigation'
  | 'issues:text-code-ratio-low'
  | 'issues:flesch-very-difficult'
  | 'issues:gunning-fog-very-high'
  | 'issues:cors-wildcard-with-credentials'
  | 'issues:cors-wildcard-origin'
  | 'issues:http-not-https'
  | 'issues:mixed-content-active'
  | 'issues:mixed-content-passive'
  | 'issues:render-blocking-critical'
  | 'issues:og-image-too-large'
  | 'issues:twitter-image-too-large'
  | 'issues:og-image-wrong-aspect'
  | 'issues:twitter-image-wrong-aspect'
  | 'issues:og-incomplete'
  | 'issues:twitter-incomplete'
  | 'issues:og-image-not-200'
  | 'issues:twitter-image-not-200'
  | 'issues:low-contrast-text'
  | 'issues:focus-outline-suppressed'
  | 'issues:font-too-small'
  | 'issues:tap-targets-too-small'
  | 'issues:pagination-sequence-break'
  | 'issues:links-per-page-too-many'
  | 'tab:redirects'
  | 'tab:canonicals'
  | 'tab:directives'
  | 'tab:pagination'
  | 'tab:hreflang'
  | 'tab:amp'
  | 'tab:social'
  | 'tab:structured-data'
  | 'tab:meta-refresh'
  | 'tab:custom-extraction'
  | 'tab:custom-search'
  | 'tab:security'
  | 'tab:duplicates'
  | 'tab:serp'
  | 'issues:hreflang-inconsistent-lang'
  | 'issues:page-many-requests'
  | 'issues:over-budget'
  | 'issues:http3-not-supported'
  // V2 Faz 15 — virtual severity-rollup categories: the union of every
  // issue category mapped to that tier in ISSUE_SEVERITY (issue-severity.ts).
  // Backs the "split bulk export by severity" feature and is queryable
  // anywhere a UrlCategory is accepted (query_urls, sidebar, MCP).
  | 'issues:severity-critical'
  | 'issues:severity-warning'
  | 'issues:severity-info'

export type Indexability =
  | 'indexable'
  | 'non-indexable:noindex'
  | 'non-indexable:canonical'
  | 'non-indexable:robots-blocked'
  | 'non-indexable:redirect'
  | 'non-indexable:client-error'
  | 'non-indexable:server-error'
  // The request got no HTTP answer at all: timeout, refused connection, DNS.
  | 'non-indexable:no-response'
  // Bot protection (Cloudflare challenge, WAF block) or a rate limit
  // answered instead of the page. Not "non-indexable": search engines are
  // usually let through, the crawler wasn't — indexability is unknown.
  | 'unknown:bot-blocked'
  // An external link the crawler chose not to request (a private or internal
  // address). Nothing was asked, so there is no answer to judge: not a
  // failure, not a broken link.
  | 'unknown:skipped';

export type ContentKind = 'html' | 'css' | 'js' | 'image' | 'pdf' | 'font' | 'other';

/** Which structured-data check a {@link SchemaFinding} failed. */
export type SchemaFindingKind = 'unknown-type' | 'missing-required' | 'missing-recommended';

/**
 * One structured-data validation finding on a page — the detail behind
 * the `schemaUnknownTypes` / `schemaMissingRequired` /
 * `schemaMissingRecommended` counters, which only say how many nodes
 * failed. Stored as a JSON array in `CrawlUrlRow.schemaFindings`.
 */
export interface SchemaFinding {
  /** Zero-based index of the `<script type="application/ld+json">` block. */
  block: number;
  /** The node's `@type` (the raw string, for a malformed type). */
  type: string;
  kind: SchemaFindingKind;
  /**
   * The properties the node lacks. A `oneOf` group — where any one of
   * several would satisfy the rule — is a single entry joined with " | ".
   * Empty for `unknown-type`.
   */
  props: string[];
}

/** One field that differed between the desktop and mobile fetch of a page. */
export interface MobileParityField {
  /** `title` | `h1` | `metaDescription` | `canonical` | `metaRobots` | `wordCount` | `outlinks` | `status` */
  field: string;
  /** Value seen by the crawl's own user agent. */
  crawl: string | null;
  /** Value seen by the alternate user agent. */
  alternate: string | null;
}

/** Result of the post-crawl mobile-parity probe, stored as JSON on the row. */
export interface MobileParityDiff {
  /** Which user agent the probe used against the crawl's own. */
  alternate: 'mobile' | 'desktop';
  /** HTTP status the alternate fetch returned. */
  alternateStatus: number | null;
  checkedAt: string;
  fields: MobileParityField[];
}

export interface CrawlUrlRow {
  id: number;
  url: string;
  contentKind: ContentKind;
  statusCode: number | null;
  statusText: string | null;
  indexability: Indexability;
  indexabilityReason: string | null;
  title: string | null;
  titleLength: number | null;
  metaDescription: string | null;
  metaDescriptionLength: number | null;
  h1: string | null;
  h1Length: number | null;
  h1Count: number;
  h2Count: number;
  h3Count: number;
  h4Count: number;
  h5Count: number;
  h6Count: number;
  wordCount: number | null;
  canonical: string | null;
  /**
   * `canonical` resolved against the page URL and normalized — the form
   * search engines compare. `canonical` keeps the literal authored href.
   */
  canonicalResolved: string | null;
  canonicalCount: number;
  /** Distinct resolved canonical targets; >1 means the page's canonicals disagree. */
  canonicalDistinctCount: number;
  /** True when the canonical points at a different registrable domain. */
  canonicalCrossDomain: boolean;
  /** `<URL>; rel="canonical"` parsed out of the `Link:` HTTP response header. */
  canonicalHttp: string | null;
  metaRobots: string | null;
  xRobotsTag: string | null;
  contentType: string | null;
  contentLength: number | null;
  responseTimeMs: number | null;
  /**
   * Time-to-first-byte (ms) — measured as the interval between request
   * dispatch and headers receipt. `responseTimeMs - ttfbMs` therefore
   * approximates body-transfer time on the wire. Null when no successful
   * request was made (network error or pre-fetch abort).
   */
  ttfbMs: number | null;
  depth: number;
  inlinks: number;
  outlinks: number;
  /** Internal PageRank / link score, 0..100 (100 = most-linked page). Null until the post-crawl pass runs. */
  linkScore: number | null;
  imagesCount: number;
  imagesMissingAlt: number;
  /** Number of `<img>` tags with `alt=""` (decorative, distinct from missing alt). */
  imagesEmptyAlt: number;
  /** Number of `<img>` tags with `loading="lazy"`. */
  imagesLazy: number;
  /**
   * Number of `<img>` slots that participate in responsive imagery —
   * either via a `srcset` attribute on the `<img>` itself or via a
   * `<picture>` parent with `<source>` siblings. Counted per `<img>`,
   * comparable to `imagesCount` for adoption ratios.
   */
  imagesResponsive: number;
  /** Number of `<picture>` elements on the page. */
  pictureCount: number;
  /** 0/1 — set when the canonical URL string is structurally suspect (multiple `?`/`#`, control chars, unescaped reserved chars, double-encoding). */
  urlMalformed: number;
  /**
   * Crawl-trap classification, or null for an ordinary URL:
   * `repeated-segment` | `query-params` | `session-id` | `calendar`.
   */
  urlTrap: string | null;
  /** `og:type` (e.g. `website`, `article`, `product`), lowercased. */
  ogType: string | null;
  /** Raw `og:url` content, verbatim. */
  ogUrl: string | null;
  /** `og:site_name`. */
  ogSiteName: string | null;
  /** `og:locale` (e.g. `en_US`). */
  ogLocale: string | null;
  /** First `<link rel="icon" sizes>` ≥ 192px (or `sizes="any"`). PWA / Android home-screen icon. */
  androidIcon: string | null;
  /** Raw parsed Web App Manifest JSON (4 KB cap). Filled by post-crawl `runManifestProbes`. */
  manifestJson: string | null;
  /** Manifest `theme_color` field (hex / CSS color). */
  manifestThemeColor: string | null;
  /** Manifest `short_name` (home-screen label). */
  manifestShortName: string | null;
  /** Manifest `display` mode (`fullscreen` / `standalone` / `minimal-ui` / `browser`). */
  manifestDisplay: string | null;
  /** Manifest `scope` (PWA install scope URL). */
  manifestScope: string | null;
  /** Number of icons in the parsed manifest's `icons` array. */
  manifestIconCount: number;
  /** V2 Faz 16 — PDF document title (XMP `dc:title` or Info `/Title`). Null when not a PDF or no metadata found. */
  pdfTitle: string | null;
  /** PDF author (XMP `dc:creator` or Info `/Author`). */
  pdfAuthor: string | null;
  /** PDF page count (best-effort; null when undeterminable from the fetched bytes). */
  pdfPageCount: number | null;
  /** PDF creation date as ISO-8601 (parsed from XMP `xmp:CreateDate` or Info `/CreationDate D:...`). */
  pdfCreationDate: string | null;
  /** PDF producer / generator string (XMP `pdf:Producer` or Info `/Producer`). */
  pdfProducer: string | null;
  /** 1 when the page has a `<main>` element OR `role="main"`. */
  landmarkMain: number;
  /** 1 when the first focusable `<a href="#…">` matches a skip-link convention. */
  skipLinkPresent: number;
  /** Count of `role="…"` attributes with an unknown ARIA token. */
  ariaInvalidRoles: number;
  /** Surplus occurrences of `@id` across all JSON-LD blocks (duplicates). */
  schemaDuplicateIds: number;
  /** `@type` values with malformed shape (empty / whitespace / non-PascalCase). */
  schemaUnknownTypes: number;
  /** Nodes failing required-property check for Article/Product/Recipe/Event/FAQ/HowTo/etc. */
  schemaMissingRequired: number;
  /** Nodes that pass required props but omit one or more Google-recommended props (warning). */
  schemaMissingRecommended: number;
  /**
   * JSON array of {@link SchemaFinding} — which block, type and
   * properties each of the three counters above refers to. Null when the
   * page has no findings, and for rows crawled before the detail was
   * recorded (the counters alone were stored then).
   */
  schemaFindings: string | null;
  /** Total user-facing form inputs (input/textarea/select, excluding hidden/submit/button/image/reset). */
  formInputCount: number;
  /** Form inputs without label / aria-label / title (WCAG 1.3.1, 4.1.2 violation). */
  formInputUnlabeled: number;
  /**
   * JSON-stringified `Array<{ level: 1..6, text: string }>` of every
   * heading on the page in source order, or null when the page has no
   * headings. Capped at 200 entries server-side.
   */
  headings: string | null;
  /**
   * Number of times the heading sequence skips a level (e.g. h1 → h3
   * counts 1, h1 → h4 counts 1). 0 = well-formed outline. Computed
   * across the entire page, independent of the 200-entry outline cap.
   */
  headingOrderViolations: number;
  /**
   * Total subresource references the page declares — `<img>` +
   * `<script src>` + `<link rel="stylesheet">` + `<iframe>` +
   * `<video src>` + `<audio src>`. Each DOM node counted once.
   */
  subresourceRequestCount: number;
  /**
   * Raw `Server` response header (e.g. `"nginx/1.25.0"`, `"cloudflare"`,
   * `"Apache/2.4.41 (Ubuntu)"`). Useful for stack auditing — surfaces
   * what server software the site is running and its version. Null when
   * the server didn't send a `Server` header.
   */
  serverHeader: string | null;
  /**
   * Per-page count of distinct internal uncrawlable links — see
   * {@link UncrawlableLinkKind}. Surfaces in the "JS-Only Navigation"
   * issue filter; the links themselves are in the page's Outlinks.
   */
  jsOnlyLinksCount: number;
  /**
   * Visible-text bytes / total HTML bytes as integer percent (0–100).
   * Low ratio (<10%) suggests heavy script/template scaffolding with
   * little crawlable content. Null on non-HTML or empty pages.
   */
  textCodeRatio: number | null;
  /**
   * Readability scores derived from the body text. All `null` when the
   * page has too little prose (<50 words or zero sentences) for a
   * stable score. Higher Flesch = easier to read; lower grade/Fog =
   * easier to read.
   */
  fleschReadingEase: number | null;
  fleschKincaidGrade: number | null;
  gunningFogIndex: number | null;
  /** Sentence count over body text. Used by all three formulas. */
  sentenceCount: number;
  /** Complex-word count (≥3 syllables, sans common suffixes). */
  complexWordCount: number;
  /**
   * CORS response headers — captured raw for the audit/issue filters and
   * rendered verbatim in the URL Details panel. `corsAllowCredentials`
   * is a tri-state: -1 (header absent), 0 (`false`), 1 (`true`). The
   * "wildcard origin + credentials true" combination is a known XSS-
   * leveraged credential-theft vector, surfaced as a critical issue.
   */
  corsAllowOrigin: string | null;
  corsAllowCredentials: number;
  corsAllowMethods: string | null;
  corsAllowHeaders: string | null;
  redirectTarget: string | null;
  lang: string | null;
  viewport: string | null;
  ogTitle: string | null;
  ogDescription: string | null;
  ogImage: string | null;
  twitterCard: string | null;
  twitterTitle: string | null;
  twitterDescription: string | null;
  twitterImage: string | null;
  /**
   * V2 Faz 16 #1 — Pixel dimensions of the `og:image` / `twitter:image`,
   * resolved by the post-crawl social-image probe (ranged GET + header
   * parse). `null` = not probed (no social image, or probe disabled);
   * `0` = probed but undecodable / fetch failed; `>0` = real dimension.
   * Drive the social-card aspect-ratio issue filters.
   */
  ogImageWidth: number | null;
  ogImageHeight: number | null;
  twitterImageWidth: number | null;
  twitterImageHeight: number | null;
  metaKeywords: string | null;
  metaAuthor: string | null;
  metaGenerator: string | null;
  themeColor: string | null;
  hsts: string | null;
  xFrameOptions: string | null;
  xContentTypeOptions: string | null;
  contentEncoding: string | null;
  schemaTypes: string | null;
  schemaBlockCount: number;
  schemaInvalidCount: number;
  /** Microdata `[itemscope]` element count on the page. */
  microdataCount: number;
  /** RDFa `[typeof]` / `[vocab]` / `[property]` attribute count. */
  rdfaCount: number;
  /** `<form action="http://…">` count when the page itself is HTTPS. */
  insecureFormActionCount: number;
  /** Third-party `<script>` / `<link rel=stylesheet>` without `integrity`. */
  missingSriCount: number;
  /** Render-blocking `<head>` resources count (script/link rel=stylesheet). */
  renderBlockingCount: number;
  /** Whether the response declared `Connection: keep-alive` / HTTP/1.1 implicit keep-alive. */
  keepAlive: boolean;
  /**
   * JSON-stringified array of detected analytics / marketing trackers, e.g.
   * `[{"name":"Google Analytics 4","id":"G-ABC123"}]`. Null when no
   * trackers were detected. Schema: `Array<{ name: string; id: string | null }>`.
   */
  analyticsTrackers: string | null;
  /** Estimated SERP pixel width of `title` (Arial 18 px). 0 when no title. */
  titlePixelWidth: number;
  /** Estimated SERP pixel width of `metaDescription` (Arial 13 px-equiv). */
  metaPixelWidth: number;
  /** Total Set-Cookie response-headers seen on this page. */
  cookiesCount: number;
  /** Cookies that don't set the `Secure` flag. */
  cookiesInsecure: number;
  /** Cookies that don't set `HttpOnly`. */
  cookiesNoHttpOnly: number;
  /** Cookies that don't set `SameSite=…`. */
  cookiesNoSameSite: number;
  /**
   * Best-effort HTTP protocol indicator inferred from the `Alt-Svc`
   * response header. `'h2'` / `'h3'` when the origin advertises HTTP/2
   * or HTTP/3 support, `'http/1.1'` otherwise. Null when no Alt-Svc was
   * observed and we have no other signal.
   */
  httpProtocol: string | null;
  /** Query-string length in characters (0 when no `?`). */
  queryStringLength: number;
  paginationNext: string | null;
  paginationPrev: string | null;
  /** True when this URL is part of a paginated cluster whose ordinal
   * sequence has a gap (e.g. ?page=1, ?page=2, ?page=4 — 3 missing).
   * Set by the post-crawl `recomputePaginationSequence()` pass. */
  paginationSequenceBreak: boolean;
  /** JSON-stringified array of `{ lang, href }` objects, or null. */
  hreflangs: string | null;
  hreflangCount: number;
  /** JSON-stringified array of `{ contentLoc, playerLoc, thumbnail }` video
   *  objects for the video-sitemap variant, or null. */
  videos: string | null;
  amphtml: string | null;
  /**
   * Separate-URL mobile version declared by
   * `<link rel="alternate" media="only screen and (max-width: …)">`.
   * The m-dot pattern: desktop page points here, the mobile page points
   * back with a canonical. Null on responsive sites, which is most of
   * them — a non-null value without a reciprocal canonical is the
   * classic broken m-dot setup.
   */
  mobileAlternate: string | null;
  /** `charset=` of the HTTP Content-Type header (WHATWG-canonical encoding name). */
  httpCharset: string | null;
  /** Encoding the document declares in `<meta charset>` / `http-equiv` (canonical name). */
  metaCharset: string | null;
  /** `<link rel="canonical">` elements placed inside `<body>` — search engines ignore them. */
  canonicalOutsideHead: number;
  /** `<link rel="alternate" hreflang>` elements placed inside `<body>` — ignored likewise. */
  hreflangOutsideHead: number;
  /** Primary language the main-content prose is written in (`tr`, `en`, …); null when unclear. */
  contentLang: string | null;
  /** `html[lang]` declares a language the prose is clearly not written in. */
  langMismatch: boolean;
  /** Soft 404 evidence: 0 none, 1 "not found" wording on a thin 2xx page, 2 serves the site's 404 template. */
  soft404: number;
  /** Noindex added by JavaScript: 0 none, 1 inline-script evidence (text mode), 2 confirmed by rendering. */
  jsNoindex: number;
  /** `<title>` changed by JavaScript: 0 none, 1 inline-script evidence (text mode), 2 confirmed by rendering. */
  jsTitleChanged: number;
  /** The title JavaScript sets, when it can be read; null otherwise. */
  jsTitle: string | null;
  /** Highest estimated text similarity (%) to another page in its near-duplicate cluster. */
  nearDupSimilarity: number | null;
  /** True when the page declares `<html ⚡>` / `<html amp>`. AMP-for-Ads
   *  / AMP-for-Email variants (`⚡4ads`, `⚡4email`) count too. */
  ampPage: boolean;
  /** JSON-stringified array of AMP smoke-validator error codes (e.g.
   *  `["missing-boilerplate","forbidden-script-tag"]`), or null when
   *  not an AMP page / clean validation. */
  ampValidationErrors: string | null;
  /** V2 Faz 14 #5 — Boilerplate coverage percentage (0-100) from the
   *  post-crawl sampling pass. Pages whose unique 5-word shingles are
   *  >50% boilerplate (= repeated across the cluster of sampled pages)
   *  are flagged as templated / thin-content. NULL when the page
   *  wasn't in the sample (no body snapshot, or sample LIMIT exceeded). */
  boilerplateCoverage: number | null;
  /**
   * V2 Faz 16 — accessibility audit from the JS-render in-page pass.
   * `a11yLowContrast` = number of sampled text elements below the WCAG AA
   * contrast threshold. `a11yFocusSuppressed` = 1 when a stylesheet rule
   * removes the keyboard focus outline without a compensating indicator,
   * 0 when clean. Both `null` when the page wasn't rendered with the
   * a11y audit enabled (text mode, or audit off).
   */
  a11yLowContrast: number | null;
  a11yFocusSuppressed: number | null;
  /** Mobile-usability a11y counts (JS-render pass), NULL until audited.
   *  `a11ySmallFont` = sampled text elements rendered below ~12px;
   *  `a11yTapTargetsSmall` = interactive elements below 24×24 CSS px. */
  a11ySmallFont: number | null;
  a11yTapTargetsSmall: number | null;
  /**
   * V2 Faz 15 — performance budget verdict, a bitmask: 1=response time,
   * 2=transfer size, 4=LCP, 8=CLS. 0 = evaluated and within budget,
   * >0 = one or more ceilings exceeded. NULL when the budget pass didn't
   * run (disabled) or the page wasn't an internal 200 HTML page.
   */
  budgetStatus: number | null;
  favicon: string | null;
  /** Resolved `<link rel="apple-touch-icon">` URL, else null. */
  appleTouchIcon: string | null;
  /** Resolved `<link rel="manifest">` URL (web app manifest), else null. */
  manifestUrl: string | null;
  /** Resolved RSS / Atom `<link rel="alternate" type="application/rss+xml|atom+xml">` URL, else null. */
  feedUrl: string | null;
  mixedContentCount: number;
  /**
   * Active mixed content — script / iframe / object / embed / stylesheet
   * served over HTTP from an HTTPS page. Browsers BLOCK these silently
   * so the page is missing JS/CSS the user can't see in the rendered DOM.
   */
  mixedContentActive: number;
  /**
   * Passive mixed content — img / video / audio / source over HTTP from
   * an HTTPS page. Rendered but the URL bar shows "Not Secure".
   */
  mixedContentPassive: number;
  /** Number of `<title>` elements (>1 is a duplicate-tag issue). */
  titleCount: number;
  /** Number of internal hyperlinks with no anchor text or alt — accessibility/SEO issue. */
  emptyAnchorCount: number;
  /** `<a>` elements whose `href` attribute is present but empty — a link to nowhere. */
  emptyHrefCount: number;
  /** Hreflang entries on this page whose `lang` is not a valid BCP-47 / `x-default` token. */
  hreflangInvalidCount: number;
  /** True if this page declares hreflang alternates but no self-referencing entry. */
  hreflangSelfRefMissing: boolean;
  /** Every hreflang annotation on this page points at the page itself — no alternates. */
  hreflangSelfOnly: boolean;
  /** The page's self-referencing hreflang names a different language than `html[lang]`. */
  hreflangLangMismatch: boolean;
  /** Hreflang declarations on this page where the target does NOT declare a reciprocal link back. */
  hreflangReciprocityMissing: number;
  /** Hreflang targets that are non-200, noindex, or canonicalised away. */
  hreflangTargetIssues: number;
  /** Crawled hreflang targets no page links to — reachable only via the annotation. */
  hreflangUnlinked: number;
  /** JSON {@link MobileParityDiff} from the post-crawl parity probe; null when not probed or identical. */
  mobileParity: string | null;
  /** Number of fields that differed between the desktop and mobile fetch (0 = identical / not probed). */
  mobileParityDiff: number;
  /**
   * Horizontal overflow of the page on a 375 px mobile viewport, from the
   * JS-render mobile-usability audit (`mobile_overflow_px`). `null` when
   * the page was never audited (`mobile_usable = -1`).
   */
  mobileOverflowPx: number | null;
  redirectChainLength: number;
  redirectFinalUrl: string | null;
  redirectLoop: boolean;
  /**
   * Canonical hops walked from this page (or, for a 3xx row, from the
   * redirect's terminal URL) until a page that canonicalises to itself.
   * 0 = self-canonical / no canonical. Filled by the redirect-chain pass.
   */
  canonicalChainLength: number;
  /** Where the canonical chain ends; null when it never leaves this page or loops. */
  canonicalFinalUrl: string | null;
  folderDepth: number;
  queryParamCount: number;
  csp: string | null;
  referrerPolicy: string | null;
  permissionsPolicy: string | null;
  /** JSON-stringified `{ term: count, ... }` or null. */
  customSearchHits: string | null;
  /** Raw `content` attribute of `<meta http-equiv="refresh">`, e.g. "5; url=/foo". */
  metaRefresh: string | null;
  /** Absolute redirect URL parsed from the meta-refresh content, when present. */
  metaRefreshUrl: string | null;
  /**
   * Absolute target of a JavaScript redirect found statically in an
   * inline `<script>` — `window.location = "…"`, `location.href = "…"`,
   * `location.replace("…")` / `assign("…")` with a string-literal target.
   * Null when no such statement is present. Heuristic: the statement may
   * sit behind a condition the crawler cannot evaluate.
   */
  jsRedirectUrl: string | null;
  /**
   * Declared character encoding (lowercased). Sourced from `<meta charset>` /
   * `<meta http-equiv="Content-Type">`, with the HTTP Content-Type
   * `charset=` parameter as fallback. Null when the page declares neither.
   */
  charset: string | null;
  /**
   * JSON-stringified `{ ruleName: value, ... }` of custom-extraction
   * results, or null when no rules are configured / nothing matched.
   * Surfaced in the URL Details panel and exported in CSV/JSON.
   */
  extractionResults: string | null;
  /**
   * 64-bit Charikar SimHash of the body text shingles, hex-encoded (16
   * chars). Null when the page has too little usable content to fingerprint.
   * Drives the post-crawl near-duplicate clustering pass.
   */
  simhash: string | null;
  /**
   * 64-bit FNV-1a hash of the full normalised body token stream, hex-
   * encoded (16 chars). Two pages with the same `contentHash` have byte-
   * identical body text post-tokenisation — the basis for "Exact Duplicate
   * Content" detection.
   */
  contentHash: string | null;
  /**
   * Cluster ID assigned by `recomputeDuplicateClusters` (post-crawl pass).
   * 0 = singleton (no near-duplicates within the configured Hamming
   * threshold). >0 = member of a near-duplicate cluster of `clusterSize`
   * pages. Within a cluster, all members share the same `clusterId`.
   */
  clusterId: number;
  /** Number of pages in this URL's near-duplicate cluster (1 = singleton). */
  clusterSize: number;
  /**
   * True when the most recent fetch returned different data than the one
   * before it — status, body content, title, description, H1, canonical,
   * robots directives, indexability, word/outlink/image counts, hreflang
   * or schema types. Set only on a re-crawl of a URL that already had a
   * response (Re-Spider, or Start pressed again on a crawled site); a
   * first crawl leaves every row false because there is no baseline.
   * Reset for the whole table when a refresh crawl begins, so it always
   * describes the latest run.
   */
  changed: boolean;
  /** Colour the user marked this row with, or null. Theirs, not the
   *  crawler's: a re-crawl of the URL leaves it alone. */
  markColor: UrlMarkColor | null;
  /** The user's note on this row, or null. Kept across re-crawls likewise. */
  note: string | null;
  crawledAt: string;
}

/**
 * Colours a row can be marked with from the grid's right-click menu, in
 * menu order. Stored by name rather than as a hex value so each theme
 * paints its own tint of it.
 */
export const URL_MARK_COLORS = [
  'red',
  'orange',
  'yellow',
  'green',
  'blue',
  'purple',
  'gray',
] as const;

export type UrlMarkColor = (typeof URL_MARK_COLORS)[number];

export function isUrlMarkColor(value: unknown): value is UrlMarkColor {
  return typeof value === 'string' && (URL_MARK_COLORS as readonly string[]).includes(value);
}

/** Longest note a row can carry, in UTF-16 code units. */
export const URL_NOTE_MAX_LENGTH = 2000;

/**
 * A note as it is stored: trimmed, cut to {@link URL_NOTE_MAX_LENGTH}, and
 * null when nothing is left — an empty note is a deleted note.
 */
export function normalizeUrlNote(note: string | null | undefined): string | null {
  const text = (note ?? '').trim().slice(0, URL_NOTE_MAX_LENGTH).trimEnd();
  return text === '' ? null : text;
}

/** The Advanced Table Search value that stands for "no colour mark". */
export const URL_MARK_NONE = 'none';

/**
 * One row in the post-crawl near-duplicate clustering view. A cluster is a
 * connected component of pages whose pairwise SimHash hamming distance is
 * ≤ `nearDuplicateHammingThreshold`. We surface each member page with
 * the cluster size for the dedicated "Duplicates" tab.
 */
export interface DuplicateClusterRow {
  /** Internal URL row id — required by the grouped Duplicates view to
   *  pivot the selection into the URL Details panel without a round-trip
   *  URL → id lookup. */
  urlId: number;
  url: string;
  statusCode: number | null;
  indexability: Indexability;
  title: string | null;
  wordCount: number | null;
  inlinks: number;
  clusterId: number;
  clusterSize: number;
  /** SimHash hex of this URL — useful for spot-checking cluster cohesion. */
  simhash: string | null;
  /** Hamming distance to the cluster representative (0 for the rep itself). */
  hammingFromRep: number;
}

/** Input for {@link FreeCrawlApi.duplicateClustersList}. */
export interface DuplicateClustersListInput {
  offset: number;
  limit: number;
}

export interface CrawlConfig {
  mode: CrawlMode;
  /** When `mode === 'list'`, URLs to fetch (one per entry). Ignored in spider mode. */
  urlList: string[];
  /**
   * Spider start URL. When `mode === 'sitemap'` this field instead holds
   * the sitemap (or sitemap-index) URL whose `<loc>` entries are crawled.
   */
  startUrl: string;
  /**
   * Optional sitemap URLs used to *seed* a spider crawl (mode `spider`
   * only). Their `<loc>` entries are fetched, parsed, and enqueued as
   * extra depth-0 seeds alongside `startUrl` — so link discovery is
   * faster/more complete and orphan detection runs against the real
   * sitemap even when it lives at a non-standard path. Empty = disabled.
   * Distinct from `discoverSitemaps` (which only records URLs, never
   * enqueues them) and from `mode === 'sitemap'` (which crawls *only*
   * the sitemap).
   */
  seedSitemapUrls: string[];
  scope: CrawlScope;
  maxDepth: number;
  maxUrls: number;
  maxConcurrency: number;
  maxRps: number;
  /**
   * Adaptive speed. Off by default. When on, the crawler treats
   * `maxConcurrency` / `maxRps` as a *ceiling* and automatically slows
   * down when the target pushes back — a 429/503 (or a `Retry-After`
   * header) shrinks the dispatch rate and concurrency, and a sustained
   * run of clean responses gradually restores them toward the ceiling.
   * When off, the crawler holds exactly the configured rate regardless
   * of how the server responds (the previous, only, behaviour).
   */
  adaptiveSpeed: boolean;
  requestTimeoutMs: number;
  userAgent: string;
  /**
   * Device the crawl emulates.
   *  - `desktop` — use `userAgent` as-is (default).
   *  - `mobile`  — override every request's User-Agent with a smartphone UA
   *                (`MOBILE_USER_AGENT`) so servers that serve a different
   *                mobile HTML (dynamic serving / adaptive delivery) return
   *                their mobile version; in JS-render mode the browser also
   *                uses a mobile viewport (`isMobile`, touch, DPR 3).
   * Applies to page fetches, robots.txt, sitemap fetches, and the start-URL
   * probe — the whole crawl sees the mobile site.
   */
  deviceMode: 'desktop' | 'mobile';
  followRedirects: boolean;
  respectRobotsTxt: boolean;
  /**
   * Honour a robots.txt `Crawl-delay` directive. Default `false`.
   *
   * `Crawl-delay` is not part of the Robots Exclusion Protocol (RFC 9309);
   * Google ignores it outright and Screaming Frog does not implement it.
   * Sites routinely publish values tuned for 2005-era bulk scrapers —
   * `Crawl-delay: 30` is common — which, honoured literally, turns a
   * 500-URL crawl from ~40 s into ~4 hours. Because the value is almost
   * never calibrated to the site's actual capacity, obeying it by default
   * costs the user enormously and buys the server nothing it asked for in
   * a standardised way.
   *
   * Off by default; users who need it (own-site audits under a strict
   * ops policy, shared hosting) can switch it on. `Allow` / `Disallow`
   * are unaffected — those are the actual standard and are always
   * honoured when `respectRobotsTxt` is on.
   */
  respectCrawlDelay: boolean;
  crawlExternal: boolean;
  /**
   * Crawl internal page subresources so they appear in the Internal tab as
   * their own rows (status code, content type, size) — exactly like
   * Screaming Frog's "Check Images / CSS / JavaScript". Each fetched resource
   * counts toward `maxUrls`. Resources are leaf nodes: fetched once (headers
   * only, body discarded) but never parsed for further links. All default
   * `true` so the Internal tab shows every internal resource, not just HTML.
   *  - `checkImages` — `<img src>` + `srcset` candidates + `<picture>` sources
   *  - `checkCss`    — `<link rel="stylesheet">`
   *  - `checkJs`     — `<script src>`
   */
  checkImages: boolean;
  checkCss: boolean;
  checkJs: boolean;
  acceptLanguage: string;
  /** Per-worker delay inserted *after* each request (ms). 0 = disabled. */
  crawlDelayMs: number;
  /** Max retry attempts on retryable HTTP answers — 5xx / 429 (0 = no retry). */
  retryAttempts: number;
  /** Max retry attempts for a request that got no response at all —
   *  timeout, connection reset or refused (0 = no retry). */
  connectionFailureRetries: number;
  /** Pause the crawl when a host that was answering stops responding
   *  (10 requests in a row with no response), instead of failing the rest
   *  of the queue. Resume continues where it stopped. */
  pauseOnHostUnresponsive: boolean;
  /** Initial backoff (ms) — doubles on each attempt. */
  retryInitialDelayMs: number;
  /**
   * Persist `rel="nofollow"` links in the `links` table.
   * Default `false` — nofollow links are never stored, never probed as
   * externals, and don't count toward `urls.outlinks`. Screaming-Frog
   * style "Respect Nofollow" behaviour: nofollow links exist only as
   * hints to search engines, not as part of the crawl graph.
   */
  storeNofollowLinks: boolean;
  /**
   * Extra headers — key/value pairs added on top of the defaults
   * (User-Agent, Accept-Language, Accept-Encoding). User values override
   * defaults when keys collide (case-insensitive). Typical uses: auth
   * tokens, custom routing hints, X-Forwarded-For. Like `auth`, sent only
   * to URLs inside the credential boundary (`createCredentialGate`), never
   * to external hosts.
   */
  customHeaders: Record<string, string>;
  /**
   * If non-empty, only URLs matching at least one of these regexes are
   * enqueued. The start URL is always crawled regardless. Patterns are
   * tested against the full URL string.
   */
  includePatterns: string[];
  /** URLs matching any of these regexes are skipped during enqueue. */
  excludePatterns: string[];
  /**
   * Don't follow links that sit in these page regions (detected from the
   * surrounding `<nav>` / `<header>` / `<footer>` / `<aside>`). The links
   * stay in the link graph — inlinks and anchor reports are unchanged —
   * they just don't send the crawler anywhere. A target also linked from
   * an allowed spot is still followed.
   */
  excludeLinkPositions: LinkPosition[];
  /**
   * Same, by CSS selector: links inside any element matching one of these
   * (`.facets`, `#filters`, `nav.mega-menu`) are not followed.
   */
  excludeLinkSelectors: string[];
  /**
   * Crawl-trap guard. A single path segment repeated this many times or
   * more (`/shop/shop/shop/…`) is a link loop — almost always a relative-
   * href bug — and those URLs are dropped at enqueue so the crawl cannot
   * run away. Every drop is counted and reported at the end of the crawl,
   * never silently. 0 disables the guard.
   *
   * Only this shape is acted on automatically: it has no legitimate
   * counterpart. The other trap kinds (faceted navigation, session IDs,
   * calendar widgets) are detected and flagged as issues but still
   * crawled, because real archive and filter pages look identical.
   */
  maxRepeatedPathSegments: number;
  /**
   * Flag URLs carrying more than this many query parameters as faceted-
   * navigation traps. Detection only — the URLs are still crawled. 0
   * disables the check.
   */
  maxQueryParams: number;
  /**
   * On crawl start, discover sitemap.xml URLs from robots.txt + default
   * paths and persist their entries into `sitemap_urls`. Used for the
   * post-crawl Sitemap issue filters (non-indexable URLs declared in the
   * sitemap, etc.). Default `true` — cheap I/O, high SEO value.
   */
  discoverSitemaps: boolean;
  /**
   * Free-form keyword/phrase list searched (case-insensitive, literal
   * substring) inside every crawled page's body text. Each term's hit
   * count is stored per URL — useful for content audits ("how many pages
   * mention 'pricing'?", "where do we still say 'beta'?"). Empty array
   * disables the scan entirely (cost: zero).
   */
  customSearchTerms: string[];
  /**
   * URL rewriting — applied at normalization time so the seen-set, link
   * graph, and DB rows all use the canonical form. All flags default off
   * (opt-in) because each one collapses what some sites treat as
   * distinct URLs and can mask bugs if applied incorrectly.
   */
  /** Strip leading `www.` from the host (`www.x.com/y` → `x.com/y`). */
  stripWww: boolean;
  /** Upgrade `http://` to `https://` before fetching. Breaks HTTP-only sites. */
  forceHttps: boolean;
  /** Lowercase the URL path component. Host is already case-insensitive per the URL spec. */
  lowercasePath: boolean;
  /**
   * Trailing-slash policy:
   *  - `leave`  — never touch (default)
   *  - `strip`  — `…/foo/` → `…/foo`  (root `/` stays as-is)
   *  - `add`    — `…/foo` → `…/foo/`  (only when path has no trailing `.ext`)
   */
  trailingSlash: 'leave' | 'strip' | 'add';
  /**
   * Query-param whitelist. When non-empty, the normalizer drops every
   * query parameter not on this list (case-insensitive). Empty list keeps
   * the legacy behaviour (strip only utm_* / fbclid / gclid / mc_*).
   */
  keepQueryParams: string[];
  /**
   * Sort query parameters alphabetically so `?b=2&a=1` and `?a=1&b=2`
   * collapse to one URL instead of two rows that read as duplicates.
   * Repeated keys keep their relative order. Off by default because a
   * few servers route on positional parameter order.
   */
  sortQueryParams: boolean;
  /**
   * Collapse repeated slashes in the path (`/a//b` → `/a/b`). Servers
   * serve these identically, so the variant is a false duplicate. Off by
   * default — a few frameworks treat empty path segments as real data.
   */
  collapseDuplicateSlashes: boolean;
  /**
   * Regex rewrites applied to the fully-normalized URL string in order.
   * Each entry is `{pattern, replacement, flags?}` where `flags` defaults
   * to `g`. The result is re-parsed as a URL — if the rewrite produces an
   * invalid URL the link is dropped at normalization time, so authors
   * should test patterns in the Settings → URL Rewriting preview field
   * before saving.
   */
  urlRegexRewrites: Array<{ pattern: string; replacement: string; flags?: string }>;
  /**
   * Hardware / resource caps. All `0` means unlimited.
   *
   *  - `memoryLimitMb`: when crawler RSS exceeds this, the queue is
   *    auto-paused. It auto-resumes once RSS falls below 80% of the limit.
   *    Lets the user run a 1M-URL crawl on a constrained machine without
   *    OOMs. Soft cap — not a hard `--max-old-space-size` enforcement.
   *  - `maxQueueSize`: hard cap on the in-memory pending queue (`enqueue`
   *    drops new items beyond this). Bounds peak heap during fan-out
   *    bursts (e.g. a sitemap dump of 100k URLs). `seen`-set still grows.
   *  - `processPriority`: OS scheduler hint. `idle` and `below-normal`
   *    let the user keep the machine usable while crawling.
   */
  memoryLimitMb: number;
  maxQueueSize: number;
  processPriority: 'normal' | 'below-normal' | 'idle';
  /**
   * Maximum SimHash hamming distance (0–64) at which two pages are still
   * considered near-duplicates. SimHash only catches near-identical
   * copies — two posts sharing 96% of their wording sit ~15 bits apart —
   * so text similarity is judged by `nearDuplicateSimilarity`. 0 turns
   * the SimHash pass off.
   */
  nearDuplicateHammingThreshold: number;
  /**
   * Minimum estimated text similarity (percent, word level) at which two
   * pages are clustered as near-duplicates, measured with MinHash over
   * word 3-shingles of the main content. 90 matches Screaming Frog's
   * default. 0 turns the similarity pass off.
   */
  nearDuplicateSimilarity: number;
  /**
   * If true, only pages flagged `indexability = 'indexable'` participate
   * in near-duplicate clustering. Indexability-blocked pages (noindex,
   * canonicalised, robots-blocked) are excluded so the duplicate report
   * surfaces issues that actually affect search visibility.
   */
  duplicatesOnlyIndexable: boolean;
  /**
   * V2 Faz 14 — Optional CSS selector that pins the duplicate-fingerprint
   * text extraction to a specific page region (e.g. `article.main`,
   * `#content`). When set, the heuristic (main / role=main / article /
   * body-minus-chrome) is bypassed and the selector wins. Empty string
   * falls back to the heuristic — typical for sites with semantic
   * HTML5 landmarks. Invalid selectors silently degrade to the
   * heuristic so a typo doesn't break the crawl.
   */
  contentAreaSelector: string;
  /**
   * Optional webhook URL that receives a single `POST` when a crawl
   * finishes (and after a scheduled crawl's export). Empty string
   * disables it. Failures are best-effort — surfaced as an `info` event
   * but never break the crawl. A chat webhook URL works like a password,
   * so the desktop stores it encrypted with the other secrets.
   */
  webhookUrl: string;
  /** Body of that POST — see {@link WebhookFormat}. */
  webhookFormat: WebhookFormat;
  /**
   * Custom extraction rules — each rule is run against every crawled
   * HTML page; results are stored on the URL row as a JSON object
   * `{ ruleName: value, ... }`. Up to 10 rules supported (matches
   * Screaming Frog's free-tier cap; cost grows linearly).
   */
  customExtractionRules: CustomExtractionRule[];
  /**
   * HTTP authentication applied on every fetch. `none` is the default.
   * `basic` sends `Authorization: Basic <base64(user:pass)>`; `bearer`
   * sends `Authorization: Bearer <token>`; `digest` performs the RFC 2617
   * challenge-response handshake on the first 401.
   */
  auth: HttpAuth;
  /**
   * Form-based (cookie session) login run once before the crawl. Lets
   * FreeCrawl crawl content behind a multi-step HTML login form by
   * establishing the session cookies first and injecting them into every
   * subsequent request.
   */
  formLogin: FormLoginConfig;
  /**
   * Proxy URL — overrides `HTTPS_PROXY` / `HTTP_PROXY` env vars when
   * non-empty. HTTP/HTTPS proxies use `http://user:pass@host:port`;
   * SOCKS proxies use `socks5://`, `socks5h://`, `socks4://` or
   * `socks4a://` (the `h`/`4a` variants resolve DNS at the proxy).
   */
  proxyUrl: string;
  /**
   * URL path extensions to skip during enqueue (lowercase, without dot).
   * Useful for trimming PDFs / large media when only HTML matters.
   */
  excludeExtensions: string[];
  /**
   * Hard cap on redirect hops. Each 3xx is enqueued as its own URL so
   * exceeding this means we stop following the chain — the URL row
   * for the last hop is kept with its 3xx status. 0 disables.
   */
  maxRedirects: number;
  /**
   * URL length warning threshold (chars). The "URL Too Long" issue trips
   * when `LENGTH(url) > maxUrlLength`. Default 2048 (RFC-suggested
   * practical ceiling). 0 disables the check.
   */
  maxUrlLength: number;
  /**
   * Query-string length warning threshold (chars). Trips "Query String
   * Too Long" when `LENGTH(query) > maxQueryStringLength`. 0 disables.
   */
  maxQueryStringLength: number;
  /**
   * Path-segment depth threshold. Trips "Folder Depth Too Deep" when
   * `folder_depth > maxFolderDepth`. 0 disables. Useful for spotting
   * over-nested URL structures that bury content from crawlers.
   */
  maxFolderDepth: number;
  /**
   * Persist a per-page raw HTML snapshot in the project file so the
   * View Source detail tab can show the body. Default `true`. Disable
   * for crawls that don't need source browsing — saves ~ avg HTML size
   * per crawled URL on disk (typically 30-200 KB / page).
   */
  storeBodySnapshots: boolean;
  /**
   * Per-page body cap (bytes) when `storeBodySnapshots` is on. Bodies
   * over this are truncated and flagged. Default 1 MB — covers the
   * 99.9th percentile of HTML pages without letting one adversarial
   * 50 MB page bloat the DB. 0 disables truncation (not recommended).
   */
  bodySnapshotMaxBytes: number;
  /**
   * After the HTML crawl finishes, run a HEAD probe against every
   * internal image referenced from a crawled page so the DB picks up
   * `Content-Length` for the "Large Image" issue check. Only HEAD —
   * no body download — so cost is minimal even for image-heavy sites.
   * Default `true`. Disable to skip image weighing entirely.
   */
  probeImageSizes: boolean;
  /**
   * Image-size warning threshold (bytes). Trips the "Large Image" issue
   * when an internal image's `Content-Length` exceeds this. Default
   * 102 400 (100 KB) — Google's PageSpeed audit threshold.
   */
  largeImageBytes: number;
  /**
   * After the HTML crawl finishes, open one TLS handshake per unique
   * HTTPS host so the DB picks up cert expiry / issuer / signature
   * algorithm / protocol for the SSL audit issues. Default `true`. One
   * connect per host — typically a handful of probes for a site crawl.
   */
  probeTlsCerts: boolean;
  /**
   * After the HTML crawl finishes, GET each unique declared
   * `<link rel="manifest">` once and stamp the parsed `theme_color`,
   * `short_name`, `display`, `scope`, and icon count onto every page
   * that referenced it. Raw JSON body is preserved (4 KB cap) so the
   * Detail panel can show every custom field. Default `true` — one
   * fetch per unique manifest URL, typically site-wide singleton.
   */
  probeManifestJson: boolean;
  /**
   * After the HTML crawl finishes, ranged-GET each distinct `og:image` /
   * `twitter:image` once to read its pixel dimensions, then stamp them
   * onto every page referencing that image. Feeds the social-card
   * aspect-ratio issue filters (Facebook/LinkedIn 1.91:1, Twitter 2:1
   * or 1:1). Default `true` — social images are heavily deduplicated
   * across a site so the probe count is tiny. Only the first ~64 KB of
   * each image is read (enough for the header), so cost is minimal.
   */
  probeSocialImages: boolean;
  /**
   * After the crawl, re-fetch a sample of indexable pages with the
   * *opposite* user agent (mobile when the crawl ran as desktop, desktop
   * otherwise) and diff the SEO-relevant fields — title, H1, meta
   * description, canonical, robots, word count, link count, status.
   * Feeds `issues:mobile-parity-mismatch` and the "Mobile vs Desktop"
   * report. Default `false`: it re-downloads the sampled pages.
   */
  probeMobileParity: boolean;
  /** Pages the parity probe re-fetches, most-linked first; 0 = all indexable HTML. Default 200. */
  mobileParitySample: number;
  /**
   * V2 Faz 16 — after the crawl, fetch each internal PDF (ranged GET,
   * first few MB) and extract document metadata: title, author, page
   * count, creation date, producer. Prefers the XMP packet (uncompressed
   * by the PDF spec, so reliably parseable without a full PDF library)
   * and falls back to an uncompressed Info-dictionary scan. Default
   * `true`. No new dependency — a lightweight hand-rolled parser.
   */
  probePdfMetadata: boolean;
  /**
   * When the post-norm "Duplicate URL" issue filter runs, normalise
   * URLs (lowercase, strip query, trim trailing slash) before
   * comparing. Default `true` — the canonical SEO behaviour. Set to
   * `false` for a byte-exact match (rarely useful; surfaces nothing
   * because URLs are already deduped at insert time, but kept as a
   * config knob for symmetry with the URL-rewrite preview).
   */
  dedupePreNormalize: boolean;
  /**
   * Hostnames (lowercase, no scheme/port) that should be treated as
   * "same host" for scope purposes — used to keep CDN-served subdomains
   * (`cdn.example.com`, `static.example.com`, custom Cloudflare /
   * Fastly hostnames) within the internal crawl set rather than being
   * counted as external. Wildcards via leading `*.` are supported, e.g.
   * `*.cloudfront.net`.
   */
  cdnHosts: string[];
  /**
   * Maximum total links per page (internal + external) before the
   * "Too Many Links per Page" issue trips. Default 100 — Google's
   * historical recommendation; pages above this start to look like
   * link-farm SERPs. 0 disables the check.
   */
  maxLinksPerPage: number;
  /**
   * Maximum response time (ms). Requests that exceed this are aborted
   * and recorded as a network error — distinct from `requestTimeoutMs`
   * which is the connect+headers timeout. Use to cap individual slow
   * pages without lowering the overall fetch timeout. 0 disables.
   */
  maxResponseTimeMs: number;
  /**
   * Maximum response body size (bytes). When the `Content-Length`
   * header on the response exceeds this, the body is discarded and
   * the page is recorded with status only. Useful for trimming large
   * downloads (PDFs, archives) on bandwidth-constrained connections.
   * 0 disables.
   */
  maxFileSizeBytes: number;
  /**
   * Follow `<link rel="canonical">` like a redirect — when a 200 page
   * declares a canonical pointing elsewhere, also enqueue the canonical
   * target. Default `true`: a canonical aimed at a page nothing links to
   * (a deleted product, an old slug) is otherwise never fetched, and
   * "Canonical → Non-200 / Redirect / Noindex" can't see it.
   */
  followCanonicals: boolean;
  /**
   * Cookie policy applied to every fetch. The crawler is otherwise
   * stateless across requests; this knob lets users opt into
   * session-cookie behaviour when crawling sites that gate content
   * behind a session.
   *  - `reject-all`         (default) — never send Cookie header,
   *                          discard Set-Cookie response headers
   *  - `accept-all`         — round-trip cookies via an in-memory
   *                          jar keyed by host
   *  - `block-third-party`  — accept first-party cookies only
   *                          (same registrable domain as the page)
   */
  cookiePolicy: 'reject-all' | 'accept-all' | 'block-third-party';
  /**
   * Per-host User-Agent overrides. Map of host pattern → UA string.
   * Patterns support exact host (`m.example.com`) or leading wildcard
   * (`*.example.com`); wildcard matches any subdomain. The first
   * matching pattern wins; falls back to the global `userAgent` when
   * none match. Useful for crawling a mobile subdomain with the
   * mobile-Googlebot UA in the same run as the desktop site.
   */
  perHostUserAgents: { hostPattern: string; userAgent: string }[];
  /**
   * Named proxy profiles. The user can save multiple `(name, url)`
   * entries and pick one by name in `proxyProfileActive`. Empty
   * `proxyProfileActive` falls back to the legacy `proxyUrl` /
   * `HTTPS_PROXY` env var.
   */
  proxyProfiles: { name: string; url: string }[];
  /** Currently-selected proxy profile name. Empty = use proxyUrl
   *  (or env vars) directly without profile lookup. */
  proxyProfileActive: string;
  /**
   * Follow `<link rel="next">` and `<link rel="prev">` for pagination
   * link discovery. Default `true` — these are part of the standard
   * crawl graph; off only to debug pagination-specific issues.
   */
  followPaginationLinks: boolean;
  /**
   * Follow `<a rel="nofollow">` links (still respecting all other
   * filters). Default `false` — Screaming Frog "Respect Nofollow"
   * default. Combined with `storeNofollowLinks` for the storage side.
   */
  followNofollow: boolean;
  /**
   * Follow JavaScript-style redirects discovered in the HTML body
   * (`<meta http-equiv="refresh">` content URL, `window.location` /
   * `location.href` / `location.replace()` statements with a literal
   * target in inline scripts). Default `false` — these are heuristics;
   * when on, both targets are enqueued like a redirect target.
   */
  followJsRedirects: boolean;

  /* ------------------------------------------------------------------ *
   * Spider → Crawl matrix (Screaming Frog "Configuration → Spider →
   * Crawl"). Every link type the parser can discover gets two
   * independent switches:
   *
   *   • CRAWL — enqueue the target so it is fetched and gets its own row.
   *   • STORE — persist what the page declared, so the corresponding tab
   *             / column / table is populated.
   *
   * The two are orthogonal: "store but don't crawl" lists a declaration
   * without spending a request on it (the classic image-inventory case),
   * while "crawl but don't store" fetches a resource for its side effects
   * — validating that it loads, mining a stylesheet for its `@font-face`
   * targets — without cluttering the Internal tab with hundreds of rows.
   *
   * The crawl side of Images / CSS / JavaScript / External Links /
   * Canonicals / Pagination / Meta Refresh is carried by the pre-existing
   * `checkImages`, `checkCss`, `checkJs`, `crawlExternal`,
   * `followCanonicals`, `followPaginationLinks` and `followJsRedirects`
   * fields — the panel binds to those rather than shadowing them, so
   * there is exactly one source of truth per switch.
   *
   * Every default below reproduces the behaviour FreeCrawl had before the
   * matrix existed, so opening an older project changes nothing.
   *
   * Screaming Frog's SWF row is deliberately absent: Flash reached
   * end-of-life in 2020 and no live site still ships `.swf` objects.
   * ------------------------------------------------------------------ */

  /** Persist `<img>` declarations into the images table (and the Images
   *  tab). Independent of `checkImages`, which decides whether the image
   *  bytes are actually requested. */
  storeImages: boolean;
  /**
   * Also fetch the extra sizes an `<img>` lists in `srcset` / `<picture>`
   * (the 300×169, 768×432… copies WordPress and most CDNs generate). Off
   * by default: only the slot's own `src` is requested and the variants
   * are still stored in the Images tab. Reading lazy-loaded `data-srcset`
   * took one blog from 2,300 to 41,600 image requests, which quadrupled
   * the crawl for sizes that rarely differ in health from the original.
   */
  crawlImageVariants: boolean;
  /** Fetch internal `<video>` / `<audio>` / their `<source>` targets so
   *  they land in the Internal tab with status + size. Off by default —
   *  media files are large and rarely the point of an SEO crawl. */
  crawlMedia: boolean;
  /** Keep the crawled media resource's URL row. Only has an effect while
   *  `crawlMedia` is on — an un-fetched media file has no row to keep. */
  storeMedia: boolean;
  /** Keep the crawled stylesheet's URL row. Turn off to mine CSS for
   *  `@font-face` / `url()` targets without listing every stylesheet. */
  storeCss: boolean;
  /** Keep the crawled script's URL row. */
  storeJs: boolean;
  /** Follow internal `<a href>` hyperlinks. Off turns the crawl into a
   *  single-page fetch that still records everything the page declares. */
  crawlInternalLinks: boolean;
  /** Persist internal hyperlinks in the link graph — inlinks / outlinks,
   *  anchor-text reports, link score, internal broken links. */
  storeInternalLinks: boolean;
  /** Persist outbound hyperlinks in the link graph. */
  storeExternalLinks: boolean;
  /** Persist `<link rel="canonical">` (and its HTTP-header form) so the
   *  Canonicals tab and the canonical issue filters have data. */
  storeCanonicals: boolean;
  /** Persist `<link rel="next">` / `<link rel="prev">`. */
  storePagination: boolean;
  /** Enqueue every in-scope `<link rel="alternate" hreflang>` target.
   *  On by default: an alternate reached only through the annotation is
   *  otherwise never fetched, so reciprocity and target checks can't run
   *  on it. */
  crawlHreflang: boolean;
  /** Persist hreflang declarations (Hreflang tab + reciprocity audit). */
  storeHreflang: boolean;
  /** Enqueue the `<link rel="amphtml">` target so the AMP page is crawled
   *  as its own URL. */
  crawlAmp: boolean;
  /** Persist AMP declarations and the smoke-validator findings. */
  storeAmp: boolean;
  /** Persist `<meta http-equiv="refresh">` and its parsed target. */
  storeMetaRefresh: boolean;
  /** Enqueue internal `<iframe src>` documents as their own URLs. */
  crawlIframes: boolean;
  /** Record `<iframe src>` targets in the link graph so they show up in
   *  the page's outlinks. Excluded from the outlink *count* — an embed is
   *  not a hyperlink. */
  storeIframes: boolean;
  /** Enqueue the mobile-alternate target — the `<link rel="alternate"
   *  media="only screen and (max-width: …)">` that separate-URL (m-dot)
   *  sites use to point at their mobile version. */
  crawlMobileAlternate: boolean;
  /** Persist the mobile-alternate URL on the page row. */
  storeMobileAlternate: boolean;
  /** Record links a search engine cannot follow (see
   *  {@link UncrawlableLinkKind}): the per-page count behind "JS-Only
   *  Navigation" and the links themselves, shown in Outlinks as
   *  Uncrawlable. They are never requested. */
  storeUncrawlableLinks: boolean;
  /** With `scope: 'subfolder'`, still request links that point outside
   *  the start folder (one hop, no recursion) so their status code is
   *  known. Off leaves them undiscovered entirely. */
  checkLinksOutsideStartFolder: boolean;
  /** Follow `rel="nofollow"` on links pointing to another host. Split
   *  from `followNofollow`, which now governs internal links only. */
  followExternalNofollow: boolean;
  /** Record links whose href cannot be parsed as a URL — unencoded
   *  spaces, stray angle brackets, doubled schemes. Off drops them
   *  silently; on surfaces them in the link graph as broken. */
  crawlInvalidLinks: boolean;
  /** Crawl the URLs listed inside discovered XML sitemaps, not just
   *  record them. Turns `discoverSitemaps` from a reporting aid into a
   *  discovery source, which is what finds orphan pages. */
  crawlLinkedSitemaps: boolean;
  /**
   * Whether URLs carrying a query string are taken into the crawl at all.
   * On (default) crawls `?…` URLs like any other. Off drops them at
   * enqueue, before robots and before a request goes out — the cheap way
   * to keep a faceted navigation (`?color=red&size=xl&sort=price`) from
   * eating the whole URL budget on what is one product listing wearing a
   * thousand URLs.
   *
   * Scope of the switch, deliberately narrow:
   *  - Spider mode only. List and Sitemap mode crawl exactly the URLs the
   *    user supplied, and there is no link-follow there to run away with.
   *  - Pages only. Subresources (image / CSS / JS / media rows) are exempt
   *    because `style.css?v=7` is a cache-buster, not a facet.
   *  - The start URL is always crawled, query string and all.
   */
  crawlQueryStrings: boolean;
  /**
   * Parameter names that keep a URL crawlable while `crawlQueryStrings`
   * is off — pagination (`page`), language switches (`lang`), a product
   * id. Matched case-insensitively against parameter *names*, values are
   * not looked at.
   *
   * A URL is admitted only when **every** parameter it carries is on this
   * list: `?page=2` passes, `?page=2&color=red` does not. Any-match would
   * defeat the point, since a facet URL nearly always carries the
   * pagination parameter too.
   */
  crawlQueryStringExceptions: string[];

  /**
   * Wave 6 — Per-pass crawl-analysis toggles. Each post-crawl pass
   * can be independently disabled when the user knows the data isn't
   * needed for their audit; saves wall-clock on large crawls. All
   * default `true` because the corresponding issue filters/reports
   * silently fall back to "no data" when their pass didn't run.
   */
  /** Recompute `inlinks` count per URL after the crawl. */
  analyseInlinks: boolean;
  /** Compute internal PageRank / link score (0..100) over the link graph. */
  analyseLinkScore: boolean;
  /** Walk redirect chains, fill `redirect_chain_length` / `redirect_loop`,
   * then the canonical chains that continue from each page / redirect terminus. */
  analyseRedirectChains: boolean;
  /** Hreflang reciprocity + invalid code + target health. */
  analyseHreflang: boolean;
  /** SimHash + LSH near-duplicate clustering. */
  analyseDuplicates: boolean;
  /** Pagination ordinal-gap detection. */
  analysePagination: boolean;
  /** Materialise the heavy `urls_issues` counters (Dead External Domain,
   * Duplicate URL post-norm, Canonical Chain Multi-hop). */
  analyseIssues: boolean;
  /**
   * Issue checks silenced for this project (Settings → Issues). A
   * disabled check keeps computing — nothing is deleted — but reads as 0
   * in the overview counts, drops out of the sidebar, HTML/PDF reports,
   * bulk export and the crawl-complete webhook, and its filter matches
   * no rows. Ids are `issues:*` categories from `ISSUE_GROUPS`.
   */
  disabledIssues: UrlCategory[];
  /**
   * Per-project severity changes for issue checks (Settings → Issues):
   * category → `critical` / `warning` / `info`. Moves the check between
   * the severity rollups, the report ordering and the sidebar marker.
   */
  issueSeverityOverrides: Partial<Record<UrlCategory, 'critical' | 'warning' | 'info'>>;
  /**
   * Page-rendering strategy for the fetch layer.
   *  - `text`  (default) — fetch the raw HTML response as-is. Fast,
   *    deterministic, covers server-rendered + static sites.
   *  - `ajax`  — Old AJAX Crawling Scheme. Hashbang URLs (`…#!key=value`)
   *    are rewritten to Google's deprecated `?_escaped_fragment_=` form
   *    before fetch, so a pre-rendering server returns the snapshot HTML.
   *    No JS execution — just the URL transform.
   *  - `js` — full JavaScript rendering via Playwright/Chromium. Each URL
   *    is navigated in a headless browser; post-load DOM is captured
   *    after `ajaxTimeoutMs` / `waitSelector` settles. Slowest but
   *    required for SPA / hydration-only content.
   */
  renderingMode: 'text' | 'ajax' | 'js';

  /**
   * JS render configuration. Only consulted when `renderingMode === 'js'`.
   * Defaults are wired in `validateCrawlConfig` so unset fields don't
   * crash older projects that pre-date this block.
   */
  jsRender: JsRenderConfig;

  /**
   * V2 Faz 15 — performance budget. When enabled, the post-crawl pass
   * flags every internal HTML page whose response time, transfer size,
   * LCP, or CLS exceeds the configured ceiling. Off by default; the
   * per-page verdict lands in `urls.budget_status` and drives the
   * "Over Performance Budget" issue filter.
   */
  performanceBudget: PerformanceBudgetConfig;
}

/** Per-crawl performance budget — surfaces in Settings → Performance. */
export interface PerformanceBudgetConfig {
  /** Master switch. When false the budget pass is skipped entirely. */
  enabled: boolean;
  /** Max response time (TTFB proxy) in ms; 0 disables this check. */
  maxResponseMs: number;
  /** Max HTML transfer size in bytes; 0 disables this check. */
  maxPageBytes: number;
  /** Max LCP in ms from PageSpeed lab data; 0 disables this check. */
  maxLcpMs: number;
  /** Max CLS (unitless) from PageSpeed; 0 disables this check. */
  maxCls: number;
}

/** Per-crawl Playwright settings — surfaces in Settings → Rendering. */
export interface JsRenderConfig {
  /** Show the browser window for debugging. Default false. */
  headless: boolean;
  /** Viewport width in CSS pixels. Default 1366. */
  viewportWidth: number;
  /** Viewport height in CSS pixels. Default 768. */
  viewportHeight: number;
  /** Extra wait after navigation for SPA hydration, ms. Default 2000. */
  ajaxTimeoutMs: number;
  /** Selector to wait for before extracting DOM. Empty = skip. */
  waitSelector: string;
  /** `load` (default), `domcontentloaded`, `networkidle`, `commit`. */
  waitUntil: 'load' | 'domcontentloaded' | 'networkidle' | 'commit';
  /** Resource types Playwright should block before they hit the network. */
  blockResources: {
    image: boolean;
    font: boolean;
    media: boolean;
    stylesheet: boolean;
    script: boolean;
  };
  /** Chromium channel — '' = bundled Playwright Chromium, or 'chrome'/'msedge'. */
  browserChannel: '' | 'chrome' | 'msedge' | 'chrome-beta' | 'msedge-beta';
  /** Inject this JS into the page context BEFORE navigation. */
  prerenderJs: string;
  /** Max parallel render tabs. Defaults to crawler maxConcurrency. */
  maxPages: number;
  /**
   * Screenshot capture during JS render:
   *  - 'none'      — skip (default for speed)
   *  - 'fullpage'  — `page.screenshot({fullPage:true})`
   *  - 'fold'      — above-the-fold (viewport-sized) capture
   *  - 'both'      — fullpage + fold (two files per URL)
   */
  screenshotMode: 'none' | 'fullpage' | 'fold' | 'both';
  /** Additionally capture a mobile-viewport variant (375×667). */
  mobileScreenshot: boolean;
  /**
   * Run a second render pass at a mobile viewport to evaluate Google's
   * Mobile-Friendly checks (viewport meta, content fits viewport,
   * legible font size, tap-target spacing). Feeds the new
   * `mobile_usable` column on the urls table.
   */
  mobileUsability: boolean;
  /**
   * Detect the largest above-the-fold element after JS render and
   * store its CSS selector + bounding-box dimensions as an LCP
   * candidate. Mirrors what PageSpeed Insights reports without
   * requiring a PSI API call.
   */
  lcpCandidate: boolean;
  /**
   * Run an in-page accessibility audit on the rendered DOM: count text
   * elements whose colour contrast falls below the WCAG AA threshold
   * (4.5:1 normal, 3:1 large text) and detect stylesheet rules that
   * suppress the keyboard focus outline without a compensating
   * indicator. Requires the rendered DOM's computed styles, so it only
   * runs in JS mode. Off by default — adds an in-page evaluate pass.
   */
  a11yAudit: boolean;
  /**
   * Discover client-side routes an SPA reaches without a document
   * request: the History API (`pushState` / `replaceState` / `popstate`)
   * is hooked before the page's own scripts run, and hash-router links
   * (`#/about`) survive URL normalisation instead of collapsing onto the
   * shell document. Off by default — a hash-routed site can otherwise
   * multiply into far more URLs than the operator expected.
   */
  spaRouting: boolean;
}

/** HTTP authentication for the crawled site. Sent only to URLs inside the
 *  credential boundary (`createCredentialGate`): the start URL's origin
 *  (or the listed URLs in List mode), never to external hosts. */
export interface HttpAuth {
  /**
   *  - `none`   — no Authorization header.
   *  - `basic`  — `Authorization: Basic <base64(user:pass)>`.
   *  - `bearer` — `Authorization: Bearer <token>`.
   *  - `digest` — RFC 2617/7616 challenge-response. The first request that
   *               returns `401 WWW-Authenticate: Digest …` is retried with a
   *               computed `Authorization: Digest …` header (MD5 / SHA-256,
   *               `qop=auth`, `MD5-sess` supported).
   */
  type: 'none' | 'basic' | 'bearer' | 'digest';
  username?: string;
  password?: string;
  token?: string;
}

/**
 * A single step in a form-based login sequence. Steps run in order before
 * the crawl starts, sharing one session cookie jar so the authenticated
 * session cookies established here are injected into every crawl request.
 *
 * Field values and the step URL may reference variables captured by an
 * earlier step via `{{name}}` interpolation — the canonical multi-step
 * pattern is: GET the login page → capture the CSRF token → POST the
 * credentials together with the token.
 */
export interface FormLoginStep {
  /** Absolute URL to request. Supports `{{var}}` interpolation. */
  url: string;
  /** `GET` (e.g. to fetch a login page for CSRF capture) or `POST`
   *  (submit credentials as `application/x-www-form-urlencoded`). */
  method: 'GET' | 'POST';
  /** Form fields sent as the POST body. Values support `{{var}}`
   *  interpolation. Ignored for GET (kept for editing convenience). */
  fields: { name: string; value: string }[];
  /** After the response, capture values into named variables usable by
   *  later steps. `selector` is a CSS selector against the response HTML;
   *  `attribute` (default `value`) is the attribute to read — typically
   *  `input[name="_csrf"]` / `value` for a hidden CSRF token. */
  captures: { name: string; selector: string; attribute?: string }[];
}

/**
 * Browser-driven login for JS-heavy SPA login forms that the plain
 * undici+cheerio `steps` flow can't handle (client-rendered fields,
 * JS-built CSRF tokens, XHR-based auth). A one-shot Playwright browser
 * navigates the login page, fills the credential selectors, submits, waits
 * for the logged-in state, and its session cookies are bridged into the
 * same jar that the undici crawl path replays. Requires Playwright
 * (Faz 1 — already bundled).
 */
export interface BrowserLoginConfig {
  /** Login page URL to navigate to. */
  loginUrl: string;
  /** CSS selector for the username/email input. */
  usernameSelector: string;
  /** Username/email to type. */
  usernameValue: string;
  /** CSS selector for the password input. */
  passwordSelector: string;
  /** Password to type. */
  passwordValue: string;
  /** CSS selector for the submit button (clicked after filling). */
  submitSelector: string;
  /** Optional selector that appears only once logged in — waited for
   *  before cookies are captured (e.g. an avatar / logout link). */
  successSelector?: string;
  /** Extra settle time after submit, ms (for slow SPA redirects). */
  waitMs?: number;
  /** Opt-in: accept invalid/self-signed TLS certificates on the login
   *  page. OFF by default — typing real credentials into a page whose
   *  certificate can't be verified is a MITM risk, so the user must
   *  explicitly allow it (e.g. for an internal staging host). */
  allowInsecureTls?: boolean;
}

export interface FormLoginConfig {
  /** Master switch — when off the login sequence never runs and no
   *  session cookies are injected. */
  enabled: boolean;
  /**
   * Login strategy:
   *  - `http`    — undici + cheerio `steps` flow (default; fast, no browser).
   *  - `browser` — Playwright-driven `browser` flow for SPA login forms.
   */
  mode?: 'http' | 'browser';
  /** Ordered login steps for `http` mode. Empty = nothing to do. */
  steps: FormLoginStep[];
  /** Configuration for `browser` mode. */
  browser?: BrowserLoginConfig;
}

/**
 * One row of the Custom Extraction table. Either CSS-selector or regex
 * driven; output shape and multi-match handling are independently
 * configurable so the same rule schema covers "first occurrence",
 * "concatenated list", "count", etc.
 */
export interface CustomExtractionRule {
  /** User-visible name. Stored verbatim — also used as the JSON key. */
  name: string;
  /**
   * Extraction strategy:
   *  - `css`      — cheerio CSS selector against the parsed DOM.
   *  - `regex`    — JavaScript RegExp against the raw HTML string.
   *  - `xpath`    — XPath 1.0 subset evaluated over the parsed DOM.
   *  - `jsonpath` — JSONPath against a non-HTML JSON response body. Only
   *                 runs on responses whose body parses as JSON (e.g.
   *                 `application/json` APIs); ignored on HTML pages.
   */
  type: 'css' | 'regex' | 'xpath' | 'jsonpath';
  /**
   * `css`  → CSS selector.
   * `regex`→ regex pattern (no flags — /g is implicit).
   * `xpath`→ XPath location path, e.g. `//meta[@property='og:title']/@content`.
   * `jsonpath` → JSONPath expression, e.g. `$.products[*].price`.
   */
  selector: string;
  /** Attribute to read when `output = 'attribute'`. Ignored otherwise.
   *  For `xpath`, an `.../@attr` terminal step reads the attribute directly
   *  and overrides this field. */
  attribute?: string;
  /**
   * What to read off each match.
   *  - `text`        — visible text content (CSS / XPath element matches).
   *  - `attribute`   — value of `attribute` (CSS / XPath element matches).
   *  - `inner_html`  — innerHTML (CSS / XPath).
   *  - `outer_html`  — outerHTML (CSS / XPath).
   *  - `count`       — match count, ignores `multi`.
   *  - `regex_group` — regex capture group 1 (regex only).
   * For `jsonpath` and XPath `@attr` / `text()` terminals the matched value
   * is used directly (this field is then ignored).
   */
  output: 'text' | 'attribute' | 'inner_html' | 'outer_html' | 'count' | 'regex_group';
  /**
   * What to do when multiple matches exist:
   *  - `first`  — return the first match (default).
   *  - `last`   — return the last match.
   *  - `all`    — return JSON array of all matches.
   *  - `concat` — join with " | " separator.
   *  - `count`  — return integer count.
   */
  multi: 'first' | 'last' | 'all' | 'concat' | 'count';
}

/**
 * Input for the live "Preview" button in Settings → Custom Extraction.
 * Lets the user test selectors against a real URL without running a
 * full crawl — the response is fetched once with a single GET, parsed
 * via cheerio, and every rule is run against it. Output mirrors what
 * the crawler stores per URL so the preview is faithful to production
 * behaviour.
 */
export interface ExtractionPreviewInput {
  url: string;
  rules: CustomExtractionRule[];
  /** Optional User-Agent override; falls back to the default FreeCrawl
   *  preview UA when omitted. */
  userAgent?: string;
  /** Optional Accept-Language; mirrors crawl config. */
  acceptLanguage?: string;
}

export interface ExtractionPreviewRuleResult {
  /** Mirrors `CustomExtractionRule.name` so the renderer can correlate
   *  result rows back to rule rows. */
  name: string;
  /** JSON-serialisable extracted value. `null` when the rule matched
   *  nothing (selector missed, regex no match). */
  value: unknown;
  /** Populated when the rule itself failed (e.g. invalid regex, invalid
   *  CSS selector). Distinct from a clean "no match" — the user wants
   *  to know which selectors are broken. */
  error?: string;
}

export interface ExtractionPreviewResult {
  ok: boolean;
  /** HTTP status code when the fetch resolved. */
  statusCode?: number;
  /** Final URL after redirects (empty if not followed). */
  finalUrl?: string;
  /** Response Content-Type header. */
  contentType?: string;
  /** Total response body size in bytes. */
  byteSize?: number;
  /** Wall-clock time of the fetch in milliseconds. */
  fetchMs?: number;
  /** Per-rule results in submission order. */
  results?: ExtractionPreviewRuleResult[];
  /** Fetch-level error (DNS, timeout, network). When set, `results` is
   *  undefined. */
  error?: string;
}

/** Result of the "Export Rules" button in Settings → Custom Extraction.
 *  `filePath` empty + `bytesWritten` 0 when the user cancels the save
 *  dialog (the renderer just dismisses the action). */
export interface ExtractionRulesExportResult {
  filePath: string;
  bytesWritten: number;
}

/** Result of the "Import Rules" button. `rules` is the validated list
 *  (rejected entries excluded); `skippedCount` is how many entries in
 *  the file failed shape validation so the renderer can warn the user.
 *  All-empty on cancel. */
export interface ExtractionRulesImportResult {
  filePath: string;
  rules: CustomExtractionRule[];
  skippedCount: number;
  error?: string;
}

/**
 * Site-level soft-404 check: what the server answered for a URL that cannot
 * exist. Recorded only when that answer was a 2xx page that didn't mark
 * itself noindex — i.e. a missing page looks like a real one, so a broken
 * link on the site never shows up as a 404.
 */
export interface Soft404ProbeResult {
  /** The made-up URL that was requested. */
  url: string;
  /** The 2xx status it was answered with. */
  status: number;
  /** Where redirects ended when the request was redirected, else null. */
  finalUrl: string | null;
}

export interface OverviewCounts {
  /** Findings about the site as a whole rather than any one URL. */
  site?: {
    soft404Probe: Soft404ProbeResult | null;
    /** URLs bot protection kept the crawler from, with one example of what answered. */
    botBlocked?: { count: number; sample: string | null } | null;
  };
  summary: {
    totalInternalUrls: number;
    totalIndexable: number;
    totalNonIndexable: number;
    totalExternalUrls: number;
    /** Total distinct images discovered — the correct denominator for the
     *  image-level alt issues (missing / empty / duplicate alt). */
    totalImages: number;
  };
  internal: Record<string, number>;
  external: Record<string, number>;
  responseCodes: {
    all: number;
    blockedRobots: number;
    /** Answered by bot protection / a rate limit instead of the page — not crawled. */
    botBlocked: number;
    noResponse: number;
    success2xx: number;
    redirect3xx: number;
    clientError4xx: number;
    serverError5xx: number;
  };
  security: { https: number; http: number };
  indexability: {
    indexable: number;
    nonIndexable: number;
    noindex: number;
    canonicalised: number;
    blockedRobots: number;
  };
  issues: {
    titleMissing: number;
    titleTooLong: number;
    titleTooShort: number;
    titleDuplicate: number;
    metaMissing: number;
    metaTooLong: number;
    metaTooShort: number;
    metaDuplicate: number;
    h1Missing: number;
    h1Duplicate: number;
    h1Multiple: number;
    headingSkippedLevel: number;
    multipleCanonicals: number;
    canonicalMissing: number;
    canonicalSelfReferencing: number;
    canonicalNonSelf: number;
    canonicalMismatch: number;
    canonicalToNon200: number;
    canonicalToRedirect: number;
    canonicalToNoindex: number;
    /**
     * URLs matching a crawl-trap shape (faceted navigation, session ID,
     * calendar navigation, repeated path segment). Detected and crawled —
     * only the repeated-segment loop is dropped at enqueue.
     */
    crawlTrap: number;
    /** Pages whose multiple canonicals resolve to *different* targets. */
    canonicalConflicting: number;
    /** Pages whose canonical points at another registrable domain. */
    canonicalCrossDomain: number;
    /** Pages declaring both noindex and a canonical to a different URL. */
    noindexCanonicalConflict: number;
    /** Redirects whose final destination is noindexed. */
    redirectToNoindex: number;
    contentThin: number;
    /** Pages whose LanguageTool check returned ≥1 spelling/grammar match. */
    spellingGrammar: number;
    responseSlow: number;
    responseVerySlow: number;
    pageLarge: number;
    urlTooLong: number;
    urlUppercase: number;
    urlUnderscore: number;
    urlMultipleSlashes: number;
    urlNonAscii: number;
    langMissing: number;
    viewportMissing: number;
    /** Pages whose mobile and desktop renditions disagree on SEO fields. */
    mobileParityMismatch: number;
    /** Audited pages whose layout overflows the mobile viewport by >4 px. */
    contentWiderThanScreen: number;
    ogMissing: number;
    twitterMissing: number;
    hstsMissing: number;
    xFrameOptionsMissing: number;
    xContentTypeOptionsMissing: number;
    cspMissing: number;
    structuredDataMissing: number;
    structuredDataInvalid: number;
    paginationBroken: number;
    hreflangXDefaultMissing: number;
    mixedContent: number;
    /**
     * Active mixed content (blocked by browser) — script/iframe/object/
     * embed/stylesheet over HTTP. Critical: subresources silently miss.
     */
    mixedContentActive: number;
    /**
     * Passive mixed content (warned but rendered) — img/video/audio/source
     * over HTTP. Lower-priority than active but still flags "Not Secure".
     */
    mixedContentPassive: number;
    faviconMissing: number;
    redirectLoop: number;
    /** 3xx rows whose terminal page canonicalises somewhere else again. */
    redirectCanonicalChain: number;
    redirectChainLong: number;
    redirectSelf: number;
    urlManyParams: number;
    compressionMissing: number;
    nonIndexableInSitemap: number;
    non200InSitemap: number;
    imageMissingAlt: number;
    metaRefreshUsed: number;
    charsetMissing: number;
    /** HTTP `Content-Type` charset and the document's `<meta charset>` disagree. */
    charsetMismatch: number;
    /** `<link rel="canonical">` placed inside `<body>`, where search engines ignore it. */
    canonicalOutsideHead: number;
    /** hreflang `<link>` elements placed inside `<body>`, where search engines ignore them. */
    hreflangOutsideHead: number;
    /** `html[lang]` declares a language the main content isn't written in. */
    langContentMismatch: number;
    /** 2xx pages that present themselves as "not found". */
    soft404: number;
    /** Redirect chains of two or more hops, counted at the chain's first URL. */
    redirectChain: number;
    /** Internally linked URLs that robots.txt blocks. */
    blockedByRobots: number;
    /** Pages whose noindex only appears once JavaScript runs. */
    noindexJsInjected: number;
    /** Pages whose `<title>` is rewritten by JavaScript. */
    titleChangedByJs: number;
    ampValidationErrors: number;
    canonicalConflictNearDuplicate: number;
    highBoilerplate: number;
    brokenLinksInternal: number;
    brokenLinksExternal: number;
    nearDuplicate: number;
    duplicateContentExact: number;
    hreflangInvalidCode: number;
    hreflangSelfRefMissing: number;
    /** Pages whose only hreflang annotations point at themselves. */
    hreflangSelfOnly: number;
    /** Pages whose self-referencing hreflang disagrees with `html[lang]`. */
    hreflangLangMismatch: number;
    hreflangReciprocityMissing: number;
    hreflangTargetIssues: number;
    hreflangUnlinked: number;
    /**
     * Internal 2xx HTML pages nothing links to (start URL excluded); null when
     * inlinks were never computed, so the count would be meaningless.
     */
    orphanPage: number | null;
    crawledNotInSitemap: number;
    redirectInSitemap: number;
    /** Sitemap URL count that the crawl never reached (in sitemap_urls but not in urls). */
    sitemapNotCrawled: number;
    h1Empty: number;
    h1TooLong: number;
    titleMultiple: number;
    urlFragment: number;
    urlSpaces: number;
    /** URLs flagged by `isUrlMalformed` (multiple `?`/`#`, control chars, unescaped reserved chars, double-encoding). */
    urlMalformed: number;
    imageEmptyAlt: number;
    /** Image uses (per page) whose `<img>` has no `title` attribute. */
    imageMissingTitle: number;
    /** Distinct images whose (non-empty) alt text is shared by ≥2 other
     *  distinct images — non-descriptive / templated alt reuse. */
    imageDuplicateAlt: number;
    linkEmptyAnchor: number;
    /** Pages with at least one `<a href="">`. */
    linkEmptyHref: number;
    appleTouchIconMissing: number;
    manifestMissing: number;
    feedMissing: number;
    titlePixelWidthTooLong: number;
    metaPixelWidthTooLong: number;
    insecureFormAction: number;
    missingSri: number;
    ttfbSlow: number;
    ttfbVerySlow: number;
    cookieNoSecure: number;
    cookieNoHttpOnly: number;
    cookieNoSameSite: number;
    queryStringTooLong: number;
    folderDepthTooDeep: number;
    http2NotSupported: number;
    /** Indexable HTML pages whose origin does not advertise HTTP/3 via Alt-Svc. */
    http3NotSupported: number;
    renderBlocking: number;
    keepaliveDisabled: number;
    titlePlaceholder: number;
    /** Indexable HTML pages with no detected analytics tracker at all. */
    analyticsMissing: number;
    /** Pages with more than one GA4 measurement ID (configuration error). */
    analyticsMultipleGa4: number;
    /** Pages still loading legacy Universal Analytics (UA-XXXXX-Y). */
    analyticsUaLegacy: number;
    /** Pages running a tracking pixel (FB / TikTok / Pinterest / LinkedIn) without a Permissions-Policy. */
    analyticsPixelWithoutPolicy: number;
    /** Pages referencing at least one internal image whose `Content-Length` exceeds the configured large-image threshold. */
    imageTooLarge: number;
    /** HTTPS pages whose host's certificate is already past `valid_to`. */
    sslCertExpired: number;
    /** HTTPS pages whose host's certificate expires within the next 30 days. */
    sslCertExpiringSoon: number;
    /** HTTPS pages negotiated on a deprecated TLS version (TLSv1.0 / TLSv1.1). */
    sslProtocolOld: number;
    /** HTTPS pages whose certificate uses a deprecated signature algorithm (SHA1 / MD5). */
    sslSignatureWeak: number;
    /** HTTPS pages whose HSTS header is missing the `preload` directive. */
    hstsNoPreload: number;
    /** HTTPS pages whose HSTS `max-age` is below the 1-year preload threshold (31536000). */
    hstsMaxAgeShort: number;
    /** HTTPS pages whose HSTS header lacks `includeSubDomains`. */
    hstsNoIncludeSubdomains: number;
    /** Pages with at least one outgoing link whose anchor text exceeds 100 chars. */
    anchorTextTooLong: number;
    /** Pages with at least one outgoing link whose anchor is a generic phrase ("click here", "read more", …). */
    anchorTextGeneric: number;
    /** Pages with at least one form input that has no associated `<label>` / aria-label / title. */
    formInputUnlabeled: number;
    /** Pages with ≥5 images but lazy-loading adoption below 50%. */
    imagesNoLazyLoading: number;
    /** Pages with ≥5 images but `srcset`/`<picture>` adoption below 50%. */
    imagesNoResponsive: number;
    /** Indexable HTML 2xx pages without a `<main>` / `role="main"` landmark. */
    landmarkMainMissing: number;
    /** Indexable HTML 2xx pages whose first focusable in-page anchor is not a recognised skip link. */
    skipLinkMissing: number;
    /** Pages with at least one `role="…"` whose every token is unknown to WAI-ARIA 1.2. */
    ariaInvalidRole: number;
    /** Pages whose response body exceeds 3 MB (critical page-weight tier). */
    pageTooLargeCritical: number;
    /** Pages declaring `rel=next`/`prev` AND a non-self canonical — pagination signals conflict. */
    paginationCanonicalConflict: number;
    /** Pages where the same `@id` appears in two or more JSON-LD entities. */
    schemaDuplicateId: number;
    /** Pages with at least one malformed `@type` (empty / whitespace / non-PascalCase). */
    schemaUnknownType: number;
    /** Pages where a high-traffic JSON-LD type is missing one or more Google-required properties. */
    schemaMissingRequired: number;
    /** Pages where a JSON-LD type passes required props but omits Google-recommended props (warning). */
    schemaMissingRecommended: number;
    /** Pages referencing at least one image whose HEAD probe returned a 4xx/5xx status. */
    imageBrokenSrc: number;
    /** Pages with at least one `<a target="_blank">` without `rel="noopener"` (reverse-tabnabbing risk). */
    targetBlankNoNoopener: number;
    /** 2xx HTML pages whose body has fewer than 30 words (near-empty / placeholder). */
    pageEmpty: number;
    /** Pages whose `og:image` is a relative URL — Facebook / LinkedIn require absolute URLs. */
    ogImageNotAbsolute: number;
    /** Pages whose `twitter:image` is a relative URL — Twitter requires absolute URLs. */
    twitterImageNotAbsolute: number;
    /** Pages whose `<link rel="canonical">` points to a relative URL — Google recommends absolute. */
    canonicalNotAbsolute: number;
    /** Pages whose meta description text matches the title verbatim (lazy SEO copy-paste). */
    descriptionEqualsTitle: number;
    /** Pages whose title is a single token (likely too generic, no SERP CTR). */
    titleSingleWord: number;
    /** Pages with > 100 outgoing external links (link-farm / spam signal). */
    externalLinksTooMany: number;
    /** Indexable HTML pages with zero outlinks (link dead-end / orphan leaf). */
    outlinksZero: number;
    /**
     * Pages with at least one internal link pointing to a 3xx redirect.
     * Wastes crawl budget and dilutes link equity — best practice is to
     * update the link to point directly at the final URL.
     */
    internalLinkToRedirect: number;
    /**
     * Pages where the H1 text equals the title text (case-insensitive,
     * trimmed). Often a CMS-default rather than an intentional SEO
     * decision — wastes the second on-page signal.
     */
    h1EqualsTitle: number;
    /**
     * Pages with at least one outgoing link to an external domain whose
     * crawled pages are mostly broken (≥3 attempts AND ≥80% error rate).
     * Hurts user experience + signals abandonment to crawlers.
     */
    deadExternalDomain: number;
    /**
     * Pages whose URL collides with another page after applying the
     * configured URL normalisation (lowercase host, trailing-slash
     * harmonisation, query-strip). Highlights canonicalisation gaps that
     * waste crawl budget and split link equity.
     */
    duplicateUrlPostNorm: number;
    /**
     * Pages whose canonical points to another canonicalised page,
     * forming a chain of length ≥ 2. Search engines may or may not
     * follow the chain — best practice is to point every page directly
     * at the final canonical.
     */
    canonicalChainMultiHop: number;
    /**
     * Pages that load at least one image larger than 200 KB without
     * `loading="lazy"` — the slowest-loading category for any page that
     * reaches LCP from a non-optimised hero image.
     */
    imageSlowLoading: number;
    /**
     * Meta description text equals the H1 text (case-insensitive,
     * trimmed) — duplicates a content signal across two channels and
     * usually means the description was never customised for SERP CTR.
     */
    descriptionEqualsH1: number;
    /**
     * Pages with at least one internal uncrawlable link (see
     * {@link UncrawlableLinkKind}). Search-engine bots can't follow
     * these — any navigation that depends on them is invisible.
     */
    jsOnlyNavigation: number;
    /**
     * Pages whose visible-text-to-HTML byte ratio is < 10% — heavy
     * JavaScript / template scaffolding with little crawlable content.
     */
    textCodeRatioLow: number;
    /**
     * Pages with Flesch Reading Ease < 30 — academic / "very difficult"
     * tier. Long sentences and dense vocabulary; SEO and user comprehension
     * suffer below this score (Hemingway uses the same threshold).
     */
    fleschVeryDifficult: number;
    /**
     * Pages with Gunning Fog Index > 17 — beyond college-graduate reading
     * level. Combined with low Flesch Reading Ease, indicates content that
     * is unlikely to be understood by a general audience.
     */
    gunningFogVeryHigh: number;
    /**
     * Pages whose `Access-Control-Allow-Origin: *` is paired with
     * `Access-Control-Allow-Credentials: true`. This combination is
     * effectively impossible per the CORS spec (browsers reject it), but
     * misconfigured servers do reach this state and any working XSS
     * could exfiltrate cookies cross-origin. Surfaced as a critical
     * security issue.
     */
    corsWildcardWithCredentials: number;
    /**
     * Pages with `Access-Control-Allow-Origin: *` (without credentials).
     * Informational — not always wrong (public APIs do this) but worth
     * reviewing on production HTML pages.
     */
    corsWildcardOrigin: number;
    /**
     * Internal URLs still served over plain HTTP. Modern Google rewards
     * HTTPS and Chrome marks HTTP pages "Not Secure". Excludes localhost
     * / 127.0.0.1 / .local hosts so local-dev crawls don't trip the
     * filter.
     */
    httpNotHttps: number;
    /**
     * Pages with > 20 render-blocking head resources (escalated tier
     * above the existing > 5 "Render-Blocking Head" issue) — almost
     * always a third-party tag bloat that murders LCP.
     */
    renderBlockingCritical: number;
    /**
     * Pages whose `og:image` exceeds 5 MB — Facebook's documented hard
     * cap is 8 MB and OG images > 5 MB are routinely silently dropped
     * by share-card renderers. Determined via the post-crawl image
     * HEAD probe `Content-Length`.
     */
    ogImageTooLarge: number;
    /**
     * Pages whose `twitter:image` exceeds 5 MB. Twitter's documented
     * max is 5 MB for JPG/PNG and 15 MB for GIF — we use 5 MB as the
     * conservative threshold that catches both card types' renderer.
     */
    twitterImageTooLarge: number;
    /**
     * Pages whose `og:image` dimensions won't render as a proper share
     * card — too small (<200 px either side) or aspect ratio far from
     * the Facebook/LinkedIn 1.91:1 recommendation. From the post-crawl
     * social-image probe.
     */
    ogImageWrongAspect: number;
    /**
     * V2 Faz 16 — text elements below the WCAG AA contrast threshold,
     * and pages whose stylesheets suppress the keyboard focus outline.
     * From the JS-render in-page accessibility audit (only populated
     * when that audit is enabled).
     */
    lowContrastText: number;
    focusOutlineSuppressed: number;
    /** Mobile-usability checks from the same in-page a11y audit. */
    fontTooSmall: number;
    tapTargetsTooSmall: number;
    /**
     * Pages whose `twitter:image` dimensions don't fit the declared
     * card type — `summary_large_image` wants ~2:1 (min 300×157),
     * `summary` (and the default) wants ~1:1 (min 144×144).
     */
    twitterImageWrongAspect: number;
    /** Pages with some OpenGraph tags but not all four required ones
     *  (`og:title`, `og:type`, `og:image`, `og:url`). */
    ogIncomplete: number;
    /** Pages whose X (Twitter) card can't render: tags without a
     *  `twitter:card`, a card with no title, or a large-image card with
     *  no image (neither `twitter:` nor `og:` fallback). */
    twitterIncomplete: number;
    /** Pages whose `og:image` / `twitter:image` answered with a non-2xx
     *  status (image probe). */
    ogImageNot200: number;
    twitterImageNot200: number;
    /**
     * Pages part of a paginated cluster whose ordinals have a gap
     * (e.g. ?page=1, ?page=2, ?page=4 — page 3 missing). Set by the
     * post-crawl `recomputePaginationSequence()` pass.
     */
    paginationSequenceBreak: number;
    /**
     * Pages whose total outgoing link count (internal + external)
     * exceeds the configured `maxLinksPerPage` threshold (default 100).
     */
    linksPerPageTooMany: number;
    /**
     * Pages declaring the same `hreflang` value with two different
     * target URLs — i.e. the page can't decide which page is the "es"
     * version. Detected by post-crawl pass `recomputeHreflangInconsistent`
     * which writes a boolean flag onto each affected URL.
     */
    hreflangInconsistentLang: number;
    /**
     * Pages whose total subresource count (img + script + stylesheet +
     * iframe + video + audio) exceeds 100 — a known LCP regression on
     * slower connections and a common consequence of unbounded third-
     * party tag injection.
     */
    pageManyRequests: number;
    /**
     * V2 Faz 15 — internal HTML pages over the configured performance
     * budget (response time / transfer size / LCP / CLS). Populated by
     * the post-crawl `recomputeBudgetViolations()` pass; 0 when the
     * budget is disabled.
     */
    overBudget: number;
  };
}

export interface CrawlProgress {
  discovered: number;
  crawled: number;
  failed: number;
  pending: number;
  currentDepth: number;
  urlsPerSecond: number;
  elapsedMs: number;
  avgResponseTimeMs: number;
  running: boolean;
  paused: boolean;
  /**
   * True from the moment the fetch loop ends (Stop, or the queue draining)
   * until the post-crawl passes have finished. `running` is already false
   * here, so the toolbar can show "Finishing…" instead of an idle Start —
   * on a 62k-page crawl those passes took 36 minutes, during which a
   * silent Stop button read as a frozen app.
   */
  finishing?: boolean;
  /**
   * What the crawler is doing right now, as the operation name the
   * freeze watchdog also sees (`post-crawl:image-probes`, `crawl:login`,
   * `idle`…). The status bar turns it into a readable step so a crawl
   * that shows Pending 0 for twenty minutes says *why*.
   */
  phase?: string;
  /** Items done / planned in the current phase, when it counts (probes). */
  phaseDone?: number;
  phaseTotal?: number;
  startUrl: string;
  /** 429 / 503 answers seen so far this crawl (every attempt). */
  rateLimitedCount?: number;
  /** Adaptive speed's current rate in URL/s while it is slowed below the
   *  configured ceiling; null when not throttling. */
  throttledRps?: number | null;
  /** Why the crawl is paused — `host-unresponsive` when the crawler paused
   *  itself because the site stopped answering. Null while running. */
  pausedReason?: 'user' | 'host-unresponsive' | null;
}

/**
 * Body shape of the crawl webhooks.
 *   - `json`    the raw summary document (Zapier, Make, n8n, own endpoints)
 *   - `slack`   Slack incoming webhook message (Block Kit)
 *   - `discord` Discord webhook embed
 *   - `teams`   Microsoft Teams Adaptive Card (Workflows / incoming webhook)
 *   - `auto`    Slack / Discord / Teams when the URL is one of theirs, else JSON
 */
export type WebhookFormat = 'auto' | 'json' | 'slack' | 'discord' | 'teams';

export const WEBHOOK_FORMATS: readonly WebhookFormat[] = ['auto', 'json', 'slack', 'discord', 'teams'];

export interface CrawlSummary {
  total: number;
  byStatus: Record<string, number>;
  byContentKind: Record<ContentKind, number>;
  byIndexability: Record<string, number>;
  avgResponseTimeMs: number;
  totalBytes: number;
}

export type LinkType = 'hyperlink' | 'image' | 'script' | 'stylesheet' | 'other';
export type LinkPathType =
  | 'absolute'
  | 'root-relative'
  | 'path-relative'
  | 'protocol-relative';
export type LinkPosition =
  | 'navigation'
  | 'header'
  | 'content'
  | 'sidebar'
  | 'footer'
  | 'aside';
export type LinkOrigin = 'html' | 'javascript' | 'css' | 'redirect' | 'canonical';

export interface DiscoveredLink {
  fromUrl: string;
  toUrl: string;
  type: LinkType;
  anchor: string | null;
  altText: string | null;
  rel: string | null;
  target: string | null;
  pathType: LinkPathType;
  linkPath: string | null;
  linkPosition: LinkPosition;
  linkOrigin: LinkOrigin;
  isInternal: boolean;
  /**
   * Every occurrence of this target on the page sits in an excluded link
   * position / selector (`excludeLinkPositions` / `excludeLinkSelectors`),
   * so the crawler records the link but does not follow it.
   */
  followExcluded?: boolean;
}

/**
 * Why a link-like element is not something a search engine can follow
 * (Google: only `<a href>` with a resolvable URL is a crawlable link).
 *   - `onclick-no-href`    `<a onclick="…">` with no href at all
 *   - `javascript-href`    `<a href="javascript:…">`
 *   - `placeholder-href`   `<a href="#" onclick="…">`
 *   - `non-anchor-href`    `<span href="…">`, `<div href="…">`, `<button href="…">`
 *   - `non-anchor-onclick` `<span onclick="location.href='…'">` and other
 *                          non-link elements whose handler navigates
 */
export type UncrawlableLinkKind =
  | 'onclick-no-href'
  | 'javascript-href'
  | 'placeholder-href'
  | 'non-anchor-href'
  | 'non-anchor-onclick';

/** One uncrawlable link on a page (Spider → Crawl → Store → Uncrawlable Links). */
export interface UncrawlableLink {
  /** Absolute http(s) URL read from the attribute or the script, when one
   *  is there; null for `javascript:void(0)`, `goTo('products')` and the like. */
  toUrl: string | null;
  /** The `href` / `onclick` value as written, whitespace-collapsed and capped. */
  code: string;
  kind: UncrawlableLinkKind;
  /** Lower-case tag name of the element (`a`, `span`, `div`, …). */
  element: string;
  anchor: string | null;
  linkPath: string | null;
  linkPosition: LinkPosition;
  /** Points at the crawled site — or at nothing we could read, which is the
   *  page's own navigation and counts as internal. */
  isInternal: boolean;
}

export interface DiscoveredImage {
  src: string;
  alt: string | null;
  width: number | null;
  height: number | null;
  isInternal: boolean;
  /**
   * A `srcset` / `<picture><source>` candidate of an `<img>` rather than
   * an image slot of its own. It carries the slot's alt, so it must not
   * count again toward Missing / Empty / Duplicate Alt — the probes
   * (broken, large) still check it.
   */
  variant?: boolean;
  /**
   * The page defers this image: `loading="lazy"` or a script-deferred
   * address on its `<img>` (a variant takes its `<img>`'s value). False
   * when any use of the URL on the page loads eagerly. Unset for
   * share-card images, which the page itself never loads.
   */
  lazy?: boolean;
  /**
   * The `<img>` carries a non-empty `title` attribute. Unset for variants
   * and share-card images — they have no `<img>` of their own to check.
   */
  hasTitle?: boolean;
}

/**
 * A non-anchor subresource referenced by a page — currently `<script src>`
 * and `<link rel="stylesheet">`. When the matching "Check CSS / JavaScript"
 * toggle is on, the crawler fetches each internal resource so it appears in
 * the Internal tab as its own row with status code, content type, and size
 * (mirrors Screaming Frog's resource crawling). `kind` is pre-classified from
 * the tag so the crawler can apply the right per-type toggle without
 * re-sniffing. Images are carried separately in {@link DiscoveredImage}.
 */
export interface DiscoveredResource {
  url: string;
  kind: ContentKind;
  isInternal: boolean;
}

export interface ImageRow {
  id: number;
  src: string;
  /** The alt for THIS usage (this page). The Images tab is per-usage: the
   *  same image on two pages is two rows, so alt/missing/empty is accurate
   *  per page rather than a lossy site-wide dedup. */
  alt: string | null;
  width: number | null;
  height: number | null;
  isInternal: boolean;
  /** Total pages this image appears on (same for every usage row of it). */
  occurrences: number;
  /** The page this usage is on. Null only for legacy projects with no
   *  `image_usages` rows (pre-per-usage crawls), which fall back to one
   *  row per distinct image. */
  fromUrl: string | null;
  /** `urls.id` of `fromUrl`, so a row click can open that page in the
   *  Detail panel. Null under the same legacy fallback as `fromUrl`. */
  fromUrlId: number | null;
  /** Transfer size in bytes. Comes from the post-crawl HEAD probe
   *  (`images.byte_size`), falling back to the crawled row's
   *  `content_length` when the image was fetched as its own URL. Null when
   *  neither ran — "unknown", never "zero". */
  byteSize: number | null;
  /** A srcset / `<picture>` candidate rather than the `<img src>` itself.
   *  Variants are neither fetched nor size-probed unless Settings › srcset
   *  Variants is on, so their `byteSize` is normally null. */
  isVariant?: boolean;
}

/** Columns the Images tab can order by. Sorting happens in SQL so the
 *  order holds across the whole result, not just the loaded page. */
export type ImagesSortKey =
  | 'src'
  | 'alt'
  | 'width'
  | 'height'
  | 'byteSize'
  | 'occurrences'
  | 'fromUrl';

/** Columns that the Advanced Filter dialog exposes for querying. */
export type FilterField =
  | 'url'
  | 'content_kind'
  | 'status_code'
  // The stored value is a code (`non-indexable:canonical`) and the grid
  // shows a translated word for it, so these two are picked from a list
  // rather than typed. `indexability` takes the column's verdict
  // (`indexable` / `non-indexable` / `unknown`), `indexability_status`
  // one exact code from the Indexability Status column.
  | 'indexability'
  | 'indexability_status'
  | 'title'
  | 'title_length'
  | 'meta_description'
  | 'meta_description_length'
  | 'h1'
  | 'h1_length'
  | 'h1_count'
  | 'h2_count'
  | 'word_count'
  | 'content_type'
  | 'content_length'
  | 'response_time_ms'
  | 'depth'
  | 'inlinks'
  | 'outlinks'
  | 'canonical'
  | 'meta_robots'
  | 'x_robots_tag'
  | 'redirect_target'
  | 'images_count'
  | 'images_missing_alt'
  // The user's own row annotations. `mark_color` is picked from the list
  // of colours (a `UrlMarkColor`, or empty for "no colour"); `note` is text.
  | 'mark_color'
  | 'note'
  // Sentinel for a custom-extraction field. The concrete rule is named by
  // `FilterClause.extractionKey`; the query layer maps it to a
  // `json_extract(extraction_results, …)` expression rather than a column.
  | 'extraction';

export type FilterOperator =
  | 'contains'
  | 'not_contains'
  | 'equals'
  | 'not_equals'
  | 'starts_with'
  | 'ends_with'
  | 'is_empty'
  | 'is_not_empty'
  | 'gt'
  | 'lt'
  | 'gte'
  | 'lte';

export interface FilterClause {
  field: FilterField;
  operator: FilterOperator;
  value: string;
  /** Only when `field === 'extraction'`: the custom-extraction rule name
   *  (the JSON key in `extraction_results`) this clause targets. */
  extractionKey?: string;
}

/** Clauses inside a group are AND'd together. */
export interface FilterGroup {
  clauses: FilterClause[];
}

/** Groups are OR'd together. Empty groups / clauses are ignored. */
export interface AdvancedFilter {
  groups: FilterGroup[];
}

export interface BrokenLinkRow {
  /** Crawled id of the linking page — lets the Broken Links grid open it in the Detail panel. */
  fromUrlId: number;
  fromUrl: string;
  fromStatusCode: number | null;
  toUrl: string;
  toStatusCode: number | null;
  anchor: string | null;
  rel: string | null;
  isInternal: boolean;
}

export interface InlinkRow {
  fromUrl: string;
  fromStatusCode: number | null;
  /** Status code of the page the inlink points *to* (the detail panel URL). */
  toStatusCode: number | null;
  toSize: number | null;
  /** Where a redirecting target ends up (`redirect_final_url`) and that page's status; null when the target does not redirect. */
  toFinalUrl: string | null;
  toFinalStatusCode: number | null;
  type: LinkType;
  anchor: string | null;
  altText: string | null;
  rel: string | null;
  target: string | null;
  pathType: LinkPathType | null;
  linkPath: string | null;
  linkPosition: LinkPosition | null;
  linkOrigin: LinkOrigin;
}

export interface OutlinkRow {
  toUrl: string;
  toStatusCode: number | null;
  toSize: number | null;
  /** Where a redirecting target ends up (`redirect_final_url`) and that page's status; null when the target does not redirect. */
  toFinalUrl: string | null;
  toFinalStatusCode: number | null;
  type: LinkType;
  anchor: string | null;
  altText: string | null;
  rel: string | null;
  target: string | null;
  pathType: LinkPathType | null;
  linkPath: string | null;
  linkPosition: LinkPosition | null;
  linkOrigin: LinkOrigin;
  isInternal: boolean;
  /** Absent on regular links. `uncrawlable` rows come from the page's
   *  uncrawlable links (`toUrl` then holds the code when no URL was read). */
  crawlability?: 'crawlable' | 'uncrawlable';
  /** Set on `uncrawlable` rows only. */
  uncrawlableKind?: UncrawlableLinkKind;
}

export interface HttpHeader {
  name: string;
  value: string;
}

export interface UrlDetail {
  row: CrawlUrlRow;
  inlinks: InlinkRow[];
  inlinksTotal: number;
  outlinks: OutlinkRow[];
  outlinksTotal: number;
  /** Captured response headers (all values), in original order. */
  headers: HttpHeader[];
}

export const DEFAULT_CRAWL_CONFIG: CrawlConfig = {
  mode: 'spider',
  urlList: [],
  startUrl: '',
  seedSitemapUrls: [],
  scope: 'subdomain',
  maxDepth: 10,
  maxUrls: 1_000_000,
  maxConcurrency: 20,
  maxRps: 20,
  adaptiveSpeed: false,
  requestTimeoutMs: 20_000,
  userAgent: 'FreeCrawlSEO/0.1 (+https://github.com/kemalai/FreeCrawl-SEO-Tool)',
  deviceMode: 'desktop',
  followRedirects: true,
  respectRobotsTxt: true,
  respectCrawlDelay: false,
  crawlExternal: false,
  checkImages: true,
  checkCss: true,
  checkJs: true,
  acceptLanguage: 'tr,en;q=0.8',
  crawlDelayMs: 0,
  retryAttempts: 2,
  connectionFailureRetries: 2,
  pauseOnHostUnresponsive: true,
  retryInitialDelayMs: 500,
  storeNofollowLinks: false,
  customHeaders: {},
  includePatterns: [],
  excludePatterns: [],
  excludeLinkPositions: [],
  excludeLinkSelectors: [],
  maxRepeatedPathSegments: 3,
  maxQueryParams: 0,
  discoverSitemaps: true,
  customSearchTerms: [],
  stripWww: false,
  forceHttps: false,
  lowercasePath: false,
  trailingSlash: 'leave',
  keepQueryParams: [],
  sortQueryParams: false,
  collapseDuplicateSlashes: false,
  urlRegexRewrites: [],
  memoryLimitMb: 0,
  maxQueueSize: 0,
  processPriority: 'normal',
  nearDuplicateHammingThreshold: 3,
  nearDuplicateSimilarity: 90,
  duplicatesOnlyIndexable: true,
  contentAreaSelector: '',
  webhookUrl: '',
  webhookFormat: 'auto',
  customExtractionRules: [],
  auth: { type: 'none' },
  formLogin: { enabled: false, steps: [] },
  proxyUrl: '',
  excludeExtensions: [],
  maxRedirects: 10,
  maxUrlLength: 2048,
  maxQueryStringLength: 0,
  maxFolderDepth: 0,
  storeBodySnapshots: true,
  bodySnapshotMaxBytes: 1_048_576,
  probeImageSizes: true,
  largeImageBytes: 102_400,
  probeTlsCerts: true,
  probeManifestJson: true,
  probeSocialImages: true,
  probeMobileParity: false,
  mobileParitySample: 200,
  probePdfMetadata: true,
  dedupePreNormalize: true,
  cdnHosts: [],
  maxLinksPerPage: 100,
  maxResponseTimeMs: 0,
  maxFileSizeBytes: 0,
  followCanonicals: true,
  followPaginationLinks: true,
  followNofollow: false,
  followJsRedirects: false,
  // Spider → Crawl matrix. Each value reproduces the behaviour that was
  // hardcoded before the matrix existed, so the defaults are a no-op.
  storeImages: true,
  crawlImageVariants: false,
  crawlMedia: false,
  storeMedia: false,
  storeCss: true,
  storeJs: true,
  crawlInternalLinks: true,
  storeInternalLinks: true,
  storeExternalLinks: true,
  storeCanonicals: true,
  storePagination: true,
  crawlHreflang: true,
  storeHreflang: true,
  crawlAmp: false,
  storeAmp: true,
  storeMetaRefresh: true,
  crawlIframes: false,
  storeIframes: false,
  crawlMobileAlternate: false,
  storeMobileAlternate: true,
  storeUncrawlableLinks: true,
  checkLinksOutsideStartFolder: true,
  followExternalNofollow: false,
  crawlInvalidLinks: false,
  crawlLinkedSitemaps: true,
  crawlQueryStrings: true,
  crawlQueryStringExceptions: [],
  analyseInlinks: true,
  analyseLinkScore: true,
  analyseRedirectChains: true,
  analyseHreflang: true,
  analyseDuplicates: true,
  analysePagination: true,
  analyseIssues: true,
  disabledIssues: [],
  issueSeverityOverrides: {},
  cookiePolicy: 'reject-all',
  perHostUserAgents: [],
  proxyProfiles: [],
  proxyProfileActive: '',
  renderingMode: 'text',
  jsRender: {
    headless: true,
    viewportWidth: 1366,
    viewportHeight: 768,
    ajaxTimeoutMs: 2000,
    waitSelector: '',
    waitUntil: 'load',
    blockResources: {
      image: false,
      font: false,
      media: true,
      stylesheet: false,
      script: false,
    },
    browserChannel: '',
    prerenderJs: '',
    maxPages: 0,
    screenshotMode: 'none',
    mobileScreenshot: false,
    mobileUsability: false,
    lcpCandidate: false,
    a11yAudit: false,
    spaRouting: false,
  },
  performanceBudget: {
    enabled: false,
    maxResponseMs: 800,
    maxPageBytes: 1048576,
    maxLcpMs: 2500,
    maxCls: 0.1,
  },
};
