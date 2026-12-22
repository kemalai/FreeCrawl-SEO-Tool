/**
 * "Crawl finished" webhook poster. Fires a single `POST <url>` with a
 * compact JSON summary so external systems (Slack via incoming webhook,
 * Discord, Zapier, an internal dashboard) can react to crawl completion
 * without tailing logs.
 *
 * Failures don't throw — they're returned in the result so the caller
 * can surface them as an info/warning event without aborting the crawl
 * teardown. Webhook delivery is best-effort by definition.
 */
import { fetch } from 'undici';
import { formatFetchError } from './http-client.js';
import type { CrawlSummary, OverviewCounts, WebhookFormat } from '@freecrawl/shared-types';
import {
  renderWebhookBody,
  resolveWebhookFormat,
  type ResolvedWebhookFormat,
  type WebhookNotice,
} from './webhook-format.js';

export interface WebhookPayload {
  /** ISO 8601 timestamp the crawl finished at. */
  finishedAt: string;
  /** The starting URL the crawl was anchored to. */
  startUrl: string;
  /** Total wall-clock duration in milliseconds. */
  durationMs: number;
  /** Aggregate counts from `db.getSummary()`. */
  summary: CrawlSummary;
  /** Top-level issue counts from `db.getOverviewCounts()`. */
  issues: OverviewCounts['issues'];
}

/** The part of the payload that is read from the project database. */
export type WebhookCounts = Pick<WebhookPayload, 'summary' | 'issues'>;

export interface WebhookResult {
  /** True iff the POST returned a 2xx response. */
  ok: boolean;
  /** HTTP status when reachable, else null. */
  status: number | null;
  /** First 500 chars of the response body or error message, without the
   *  secret parts of the webhook URL (see `withoutUrlSecrets`). */
  detail: string;
  /** Wall-clock latency of the POST. */
  durationMs: number;
}

/**
 * POST any JSON document to a webhook URL — the scheduled-export
 * notification uses this with its own payload shape. Same best-effort
 * contract as `postCrawlCompleteWebhook`: never throws.
 */
export async function postWebhookJson(
  url: string,
  payload: Record<string, unknown>,
  timeoutMs = 10_000,
): Promise<WebhookResult> {
  return postCrawlCompleteWebhook(url, payload as unknown as WebhookPayload, timeoutMs);
}

/**
 * POST a crawl notification in the body `format` asks for: the raw JSON
 * document for generic endpoints, a rendered `notice` for Slack / Discord
 * / Teams (`auto` decides from the URL). Same never-throws contract.
 */
export async function postWebhookMessage(
  url: string,
  format: WebhookFormat | undefined,
  json: Record<string, unknown>,
  notice: WebhookNotice,
  timeoutMs = 10_000,
): Promise<WebhookResult & { format: ResolvedWebhookFormat }> {
  const resolved = resolveWebhookFormat(url, format);
  const body = resolved === 'json' ? json : renderWebhookBody(resolved, notice);
  const res = await postWebhookJson(url, body, timeoutMs);
  return { ...res, format: resolved };
}

/**
 * Take the webhook URL's secrets out of a server's answer. `detail` ends up
 * in the on-disk log, and error pages like to repeat the requested path
 * ("Cannot POST /services/T00/B00/XXXX"), which for an incoming webhook is
 * the password itself. Covers the whole URL, its path, and any part of the
 * path or query that looks like a token rather than a word.
 */
function withoutUrlSecrets(text: string, url: string): string {
  const secrets = new Set<string>([url]);
  try {
    const u = new URL(url);
    const parts = [...u.pathname.split('/'), ...u.searchParams.values(), u.username, u.password];
    for (const p of [u.href, u.pathname + u.search, u.pathname]) if (p.length > 1) secrets.add(p);
    for (const p of parts) if (p.length >= 16 || (p.length >= 8 && /\d/.test(p))) secrets.add(p);
  } catch {
    /* not a URL: only its literal text can be repeated */
  }
  return [...secrets]
    .sort((a, b) => b.length - a.length)
    .reduce((out, secret) => out.replaceAll(secret, '…'), text);
}

export async function postCrawlCompleteWebhook(
  url: string,
  payload: WebhookPayload,
  timeoutMs = 10_000,
): Promise<WebhookResult> {
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), timeoutMs);
  const start = Date.now();
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'user-agent': 'FreeCrawlSEO-Webhook/0.1',
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const text = await res.text();
    return {
      ok: res.ok,
      status: res.status,
      detail: withoutUrlSecrets(text, url).slice(0, 500),
      durationMs: Date.now() - start,
    };
  } catch (err) {
    return {
      ok: false,
      status: null,
      detail: controller.signal.aborted
        ? `no answer within ${Math.round(timeoutMs / 1000)} s`
        : withoutUrlSecrets(formatFetchError(err), url).slice(0, 500),
      durationMs: Date.now() - start,
    };
  } finally {
    clearTimeout(t);
  }
}
