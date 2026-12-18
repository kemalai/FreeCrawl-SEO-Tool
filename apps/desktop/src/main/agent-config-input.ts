/**
 * Type-checks a CrawlConfig an MCP agent sends to `set_crawl_config`, and the
 * overrides it sends to `start_crawl`.
 *
 * An MCP client only sends real JSON types for properties the tool schema
 * declares; anything else may arrive as a string — `"false"`, `"20"`,
 * `"[{...}]"`. Saved as-is, `"false"` is truthy (a setting the agent
 * switched off reads as on) and a stringified list breaks every reader.
 * So each field is held to the type of its default: a string that encodes
 * the right type is decoded, anything else is refused with the field
 * named. Fields without a default (optional ones) pass through.
 *
 * Pure (no Electron) so it can be tested directly.
 */
import {
  DEFAULT_CRAWL_CONFIG,
  type CrawlConfig,
  type CrawlMode,
  type CrawlScope,
} from '@freecrawl/shared-types';

type Kind = 'string' | 'number' | 'boolean' | 'array' | 'object' | 'null' | 'other';

function kindOf(value: unknown): Kind {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  const t = typeof value;
  return t === 'string' || t === 'number' || t === 'boolean' || t === 'object' ? t : 'other';
}

/** `raw` decoded as `kind`, or `undefined` when it does not encode one. */
function decode(raw: string, kind: Kind): unknown {
  const text = raw.trim();
  if (kind === 'boolean') return text === 'true' ? true : text === 'false' ? false : undefined;
  if (kind === 'number') {
    const n = text === '' ? NaN : Number(text);
    return Number.isFinite(n) ? n : undefined;
  }
  if (kind === 'array' || kind === 'object') {
    try {
      const parsed: unknown = JSON.parse(text);
      return kindOf(parsed) === kind ? parsed : undefined;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

const DEFAULTS = DEFAULT_CRAWL_CONFIG as unknown as Record<string, unknown>;

export function coerceAgentConfig(input: unknown): Partial<CrawlConfig> {
  if (kindOf(input) !== 'object') throw new Error('A CrawlConfig object is required.');
  const out: Record<string, unknown> = {};
  const problems: string[] = [];
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    const expected = Object.hasOwn(DEFAULTS, key) ? kindOf(DEFAULTS[key]) : null;
    const got = kindOf(value);
    if (expected === null || got === expected) {
      out[key] = value;
      continue;
    }
    const decoded = got === 'string' ? decode(value as string, expected) : undefined;
    if (decoded !== undefined) {
      out[key] = decoded;
      continue;
    }
    problems.push(`\`${key}\` must be ${expected === 'array' || expected === 'object' ? 'an' : 'a'} ${expected} (got ${got})`);
  }
  if (problems.length > 0) {
    throw new Error(`Invalid CrawlConfig — nothing was saved: ${problems.join('; ')}.`);
  }
  return out as Partial<CrawlConfig>;
}

/**
 * `start_crawl`'s one-off overrides. Same type rules as
 * {@link coerceAgentConfig}, but an unknown field is refused as well: the
 * agent asked for a limit it believes is in force, so a typo
 * (`maxUrl: 100`) must not quietly start a full crawl.
 */
export function coerceAgentOverrides(input: unknown): Partial<CrawlConfig> {
  if (input === undefined || input === null) return {};
  if (kindOf(input) !== 'object') throw new Error('`configOverrides` must be an object.');
  const unknown = Object.keys(input as object).filter((key) => !Object.hasOwn(DEFAULTS, key));
  if (unknown.length > 0) {
    throw new Error(
      `Unknown setting in \`configOverrides\`: ${unknown.map((k) => `\`${k}\``).join(', ')}. ` +
        'get_crawl_config lists every setting by name.',
    );
  }
  return coerceAgentConfig(input);
}

const SCOPES: readonly CrawlScope[] = ['subdomain', 'subfolder', 'all-subdomains', 'exact-url'];
const MODES: readonly CrawlMode[] = ['spider', 'list', 'sitemap'];

/** Lowest value that still crawls something. Other numbers are clamped by
 *  the crawler. */
const MINIMUMS: ReadonlyArray<[keyof CrawlConfig, number]> = [
  ['maxUrls', 1],
  ['maxDepth', 0],
  ['maxConcurrency', 1],
];

/**
 * Throws, naming every bad field, when `config` could not run. Checked before
 * a crawl is launched or a config saved: the config is stored before the
 * crawler reads it, so one that fails there also breaks every later crawl
 * that starts from the saved settings.
 */
export function assertRunnableConfig(config: CrawlConfig): void {
  const problems: string[] = [];
  for (const [field, min] of MINIMUMS) {
    const value = config[field] as number;
    if (!(value >= min)) problems.push(`\`${field}\` must be at least ${min} (got ${value})`);
  }
  if (!SCOPES.includes(config.scope)) {
    problems.push(`\`scope\` must be one of ${SCOPES.join(', ')} (got "${config.scope}")`);
  }
  if (!MODES.includes(config.mode)) {
    problems.push(`\`mode\` must be one of ${MODES.join(', ')} (got "${config.mode}")`);
  }
  for (const field of ['includePatterns', 'excludePatterns'] as const) {
    for (const pattern of config[field] as unknown[]) {
      if (typeof pattern !== 'string') {
        problems.push(`\`${field}\` must be a list of strings`);
        break;
      }
      try {
        new RegExp(pattern.trim());
      } catch (err) {
        problems.push(`\`${field}\`: "${pattern}" is not a valid regular expression (${(err as Error).message})`);
      }
    }
  }
  if (problems.length > 0) throw new Error(`Invalid crawl settings: ${problems.join('; ')}.`);
}

/**
 * Drops stored values whose type does not match the field, so the default
 * takes over. v1.1.8 and earlier could save such a config (`maxConcurrency:
 * "fast"`), after which no crawl started from the saved settings.
 */
export function dropMistypedFields(stored: Partial<CrawlConfig>): Partial<CrawlConfig> {
  return Object.fromEntries(
    Object.entries(stored).filter(
      ([key, value]) => !Object.hasOwn(DEFAULTS, key) || kindOf(value) === kindOf(DEFAULTS[key]),
    ),
  ) as Partial<CrawlConfig>;
}

/**
 * Why `raw` cannot be a start URL, or null. A bare host ("example.com",
 * "localhost:3000") is fine, the crawler adds the scheme; any scheme other
 * than http(s) used to be accepted and turned into a nonsense host.
 */
export function startUrlProblem(raw: string): string | null {
  const url = raw.trim();
  const scheme = /^([a-z][a-z0-9+.-]*):(?!\d+(?:[/?#]|$))/i.exec(url)?.[1]?.toLowerCase();
  if (scheme !== undefined && scheme !== 'http' && scheme !== 'https') {
    return `startUrl must be an http(s) address (got "${url}").`;
  }
  return null;
}
