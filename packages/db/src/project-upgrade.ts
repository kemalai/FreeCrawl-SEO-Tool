import { existsSync, statSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { LATEST_SCHEMA_VERSION, type MigrationProgress } from './migrations.js';
import { ProjectDb } from './project-db.js';

/**
 * Tables `ProjectDb.reset()` empties, minus the two it reads before the
 * wipe for crash recovery (`project_meta`, `crawl_queue`). A table missing
 * here is only rewritten by the upgrade before being wiped — slower, never
 * wrong.
 */
const CRAWL_DATA_TABLES = [
  'image_usages',
  'images',
  'resource_usages',
  'resources',
  'links',
  'uncrawlable_links',
  'headers',
  'url_sources',
  'sitemap_urls',
  'urls',
  'urls_issues',
  'host_certs',
  'pagespeed_results',
  'crux_results',
  'spelling_results',
  'gsc_results',
  'ga4_results',
  'metrica_results',
  'ai_results',
  'seo_results',
  'gsc_inspection_results',
  'log_threats',
  'log_url_stats',
  'log_url_bot',
  'log_daily',
  'log_status',
  'log_bots',
  'log_ingests',
];

/**
 * True when the project file at `filePath` exists and has migrations left
 * to apply. A file that cannot be read answers false, so opening it the
 * usual way reports the error as before.
 */
export function projectNeedsUpgrade(filePath: string): boolean {
  if (!existsSync(filePath)) return false;
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(filePath);
    const tracked = db
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_version'")
      .get();
    if (!tracked) return true;
    const row = db.prepare('SELECT MAX(version) AS v FROM schema_version').get() as {
      v: number | null;
    };
    return (row.v ?? 0) < LATEST_SCHEMA_VERSION;
  } catch {
    return false;
  } finally {
    db?.close();
  }
}

/**
 * Space a project file must be wasting before `compact` rewrites it.
 * Below this a VACUUM would win back too little to be worth doing on
 * every launch.
 */
export const COMPACT_MIN_WASTED_BYTES = 64 * 1024 * 1024;

/**
 * Cheap pre-check for `compact`: true when the file at `filePath` is at
 * least `COMPACT_MIN_WASTED_BYTES` in size, so it might be worth
 * compacting. Reads only the file size and never opens the database.
 */
export function projectMayNeedCompacting(filePath: string): boolean {
  try {
    return statSync(filePath).size >= COMPACT_MIN_WASTED_BYTES;
  } catch {
    return false;
  }
}

export interface UpgradeProjectOptions {
  /**
   * Empty the crawl tables first. Only for a database that is wiped as soon
   * as it opens (the desktop app's scratch project), so the upgrade does not
   * spend seconds rewriting rows that are deleted right after.
   */
  discardCrawlData?: boolean;
  /**
   * Shrink the file to fit the data it still holds.
   *
   * Emptying the tables does not make the file smaller. SQLite keeps the
   * freed pages inside the file and reuses them, so a project that is wiped
   * and reused stays as large as the biggest crawl it ever held (a 20 GB
   * scratch project holding no rows was seen in the wild). Compacting runs
   * a VACUUM, but only when the file wastes at least
   * `COMPACT_MIN_WASTED_BYTES`.
   *
   * With `discardCrawlData`, the crawl tables are emptied first even when no
   * migration is pending. The VACUUM then copies only what is left (the
   * crash-recovery state), not the crawl that is about to be wiped anyway.
   */
  compact?: boolean;
  onProgress?: (progress: MigrationProgress) => void;
}

/** What `upgradeProjectFile` did to the file's size, when it compacted it. */
export interface CompactResult {
  bytesBefore: number;
  bytesAfter: number;
}

/**
 * Applies the pending migrations to the project file at `filePath`, then
 * closes it. Opening a `ProjectDb` does the same, but on whatever thread
 * opens it: the desktop app runs this on a worker first, so upgrading a
 * large project saved by an older version never blocks the window.
 *
 * Returns the size change when `compact` rewrote the file, null otherwise.
 */
export function upgradeProjectFile(
  filePath: string,
  opts: UpgradeProjectOptions = {},
): CompactResult | null {
  const compact = opts.compact === true && projectMayNeedCompacting(filePath);
  if (opts.discardCrawlData && (compact || projectNeedsUpgrade(filePath))) {
    discardCrawlData(filePath);
  }
  new ProjectDb(filePath, { onMigrationProgress: opts.onProgress }).close();
  return compact ? compactProjectFile(filePath) : null;
}

/**
 * VACUUMs the file when it wastes at least `COMPACT_MIN_WASTED_BYTES`.
 *
 * "Wasted" means the file size minus the pages that hold data, not
 * `freelist_count`. On Windows, SQLite skips the truncate when another
 * connection has the file memory-mapped. The database is then already
 * compact (no free pages) while the file keeps its old size. Measuring
 * against the file size lets the next launch finish the job.
 *
 * The truncate happens at the checkpoint that follows the VACUUM. A reader
 * still inside a transaction (the MCP server, say) makes that checkpoint
 * return busy. The VACUUM itself has still committed, and the file shrinks
 * at the next checkpoint the app runs.
 */
function compactProjectFile(filePath: string): CompactResult | null {
  const bytesBefore = statSync(filePath).size;
  const db = new DatabaseSync(filePath);
  try {
    db.exec('PRAGMA busy_timeout = 10000');
    const pragma = (name: string): number =>
      Number((db.prepare(`PRAGMA ${name}`).get() as Record<string, number>)[name]);
    const pageSize = pragma('page_size');
    const used = (pragma('page_count') - pragma('freelist_count')) * pageSize;
    if (bytesBefore - used < COMPACT_MIN_WASTED_BYTES) return null;
    db.exec('VACUUM');
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  } finally {
    db.close();
  }
  return { bytesBefore, bytesAfter: statSync(filePath).size };
}

function discardCrawlData(filePath: string): void {
  const db = new DatabaseSync(filePath);
  try {
    const tables = new Set(
      (
        db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as {
          name: string;
        }[]
      ).map((r) => r.name),
    );
    // Same reasoning as `reset()`: every table with a foreign key is emptied
    // here, and FK checks are what make a large wipe slow.
    db.exec('PRAGMA foreign_keys = OFF');
    db.exec('BEGIN');
    try {
      for (const table of CRAWL_DATA_TABLES) {
        if (tables.has(table)) db.exec(`DELETE FROM ${table}`);
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  } finally {
    db.close();
  }
}
