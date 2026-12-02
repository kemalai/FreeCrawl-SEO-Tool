import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import type { ProjectDb } from '@freecrawl/db';
import type { CrawlUrlRow, UrlCategory } from '@freecrawl/shared-types';
import { escapeCsv } from './spreadsheet.js';

const CSV_COLUMNS: (keyof CrawlUrlRow)[] = [
  'url',
  'statusCode',
  'contentKind',
  'indexability',
  'indexabilityReason',
  'title',
  'titleLength',
  'metaDescription',
  'metaDescriptionLength',
  'h1',
  'h2Count',
  'wordCount',
  'canonical',
  'canonicalHttp',
  'metaRobots',
  'xRobotsTag',
  'contentType',
  'contentLength',
  'responseTimeMs',
  'depth',
  'inlinks',
  'outlinks',
  'redirectTarget',
  'crawledAt',
  // The user's own colour mark and note, so a list exported to work
  // through carries the progress already recorded on it.
  'markColor',
  'note',
];

// Deliberately the shared implementation, not a local copy. This file had
// its own `escapeCsv` with no formula guard, so a crawled `<title>` or
// anchor text beginning with `=`, `+`, `-` or `@` — both fully controlled
// by the crawled site — was written verbatim and executed by Excel /
// LibreOffice / Sheets on open. Every bulk-export file and every
// context-menu "Export as CSV" went through here, while the Export As…
// dialog used the guarded copy: two writers reachable from one grid, only
// one of them safe.

export async function exportUrlsToCsv(
  db: ProjectDb,
  filePath: string,
  options: {
    selectedIds?: number[];
    category?: UrlCategory;
    /** Column override — appended/replaced per topic so a bulk export's
     *  custom-extraction / hreflang / security files carry their own fields
     *  instead of only the generic column set. Defaults to CSV_COLUMNS. */
    columns?: (keyof CrawlUrlRow)[];
  } = {},
): Promise<{ rowsWritten: number }> {
  let rowsWritten = 0;
  const cols = options.columns && options.columns.length > 0 ? options.columns : CSV_COLUMNS;
  const header = cols.map((c) => escapeCsv(c)).join(',') + '\n';

  const source: Iterable<CrawlUrlRow> =
    options.selectedIds && options.selectedIds.length > 0
      ? db.iterateUrlsByIds(options.selectedIds)
      : options.category && options.category !== 'all'
        ? db.iterateUrlsByCategory(options.category)
        : db.iterateAllUrls();

  const generator = async function* (): AsyncGenerator<string> {
    yield '﻿' + header;
    for (const row of source) {
      const line = cols.map((col) => escapeCsv(row[col])).join(',') + '\n';
      rowsWritten++;
      yield line;
    }
  };

  await pipeline(Readable.from(generator()), createWriteStream(filePath, { encoding: 'utf8' }));

  return { rowsWritten };
}

/** Fixed column order for the Images CSV export. Matches the columns
 *  shown in the Images tab so the file is a 1:1 export of the grid. */
const IMAGES_CSV_HEADER = [
  'Image URL',
  'Alt',
  'Width',
  'Height',
  'Internal',
  'Occurrences',
  'Size (Bytes)',
  'Page',
] as const;

/**
 * Stream every image row to a CSV file. Honours the Images tab's
 * `missingAltOnly` + `search` filters so the export matches what the
 * user is currently looking at. Streamed row-by-row so a 100K-image
 * crawl never builds a giant string in memory.
 */
const LINKS_CSV_HEADER = [
  'From URL',
  'To URL',
  'Target Status',
  'Anchor',
  'Rel',
  'Type',
  'Target',
  'Alt Text',
  'Position',
  'Path',
  'Origin',
];

/**
 * One row per stored link edge — the raw `from → to` table the Bulk
 * Export "Links (Internal / External)" files carry. Streams through the
 * keyset iterator so memory stays flat on million-link sites.
 */
export async function exportLinksToCsv(
  db: ProjectDb,
  filePath: string,
  options: { scope: 'internal' | 'external' },
): Promise<{ rowsWritten: number }> {
  let rowsWritten = 0;
  const header = LINKS_CSV_HEADER.join(',') + '\n';
  const generator = async function* (): AsyncGenerator<string> {
    yield '\ufeff' + header;
    for (const l of db.iterateLinks(options.scope)) {
      const cells = [
        l.from_url,
        l.to_url,
        l.to_status,
        l.anchor,
        l.rel,
        l.type,
        l.target,
        l.alt_text,
        l.link_position,
        l.link_path,
        l.link_origin,
      ];
      rowsWritten++;
      yield cells.map(escapeCsv).join(',') + '\n';
    }
  };
  await pipeline(Readable.from(generator()), createWriteStream(filePath, { encoding: 'utf8' }));
  return { rowsWritten };
}

const UNCRAWLABLE_LINKS_CSV_HEADER = [
  'From URL',
  'To URL',
  'Target Status',
  'Code',
  'Kind',
  'Element',
  'Anchor',
  'Internal',
  'Position',
  'Path',
];

/**
 * One row per recorded uncrawlable link (Bulk Export "Uncrawlable Links") —
 * the links behind the JS-Only Navigation filter, with the code a developer
 * has to change. `To URL` is empty when no address could be read.
 */
export async function exportUncrawlableLinksToCsv(
  db: ProjectDb,
  filePath: string,
): Promise<{ rowsWritten: number }> {
  let rowsWritten = 0;
  const header = UNCRAWLABLE_LINKS_CSV_HEADER.join(',') + '\n';
  const generator = async function* (): AsyncGenerator<string> {
    yield '﻿' + header;
    for (const l of db.iterateUncrawlableLinks()) {
      const cells = [
        l.from_url,
        l.to_url,
        l.to_status,
        l.code,
        l.kind,
        l.element,
        l.anchor,
        l.is_internal === 1 ? 'true' : 'false',
        l.link_position,
        l.link_path,
      ];
      rowsWritten++;
      yield cells.map(escapeCsv).join(',') + '\n';
    }
  };
  await pipeline(Readable.from(generator()), createWriteStream(filePath, { encoding: 'utf8' }));
  return { rowsWritten };
}

export async function exportImagesToCsv(
  db: ProjectDb,
  filePath: string,
  options: {
    missingAltOnly?: boolean;
    emptyAltOnly?: boolean;
    missingTitleOnly?: boolean;
    duplicateAltOnly?: boolean;
    search?: string;
    minByteSize?: number;
  } = {},
): Promise<{ rowsWritten: number }> {
  let rowsWritten = 0;
  const header = IMAGES_CSV_HEADER.join(',') + '\n';

  const generator = async function* (): AsyncGenerator<string> {
    yield '﻿' + header;
    for (const row of db.iterateImages({
      missingAltOnly: options.missingAltOnly,
      emptyAltOnly: options.emptyAltOnly,
      missingTitleOnly: options.missingTitleOnly,
      duplicateAltOnly: options.duplicateAltOnly,
      search: options.search,
      minByteSize: options.minByteSize,
    })) {
      const cells = [
        row.src,
        row.alt,
        row.width,
        row.height,
        row.isInternal ? 'internal' : 'external',
        row.occurrences,
        row.byteSize,
        row.fromUrl,
      ];
      rowsWritten++;
      yield cells.map(escapeCsv).join(',') + '\n';
    }
  };

  await pipeline(Readable.from(generator()), createWriteStream(filePath, { encoding: 'utf8' }));

  return { rowsWritten };
}

/** Fixed column order for the Broken Links CSV export. */
const BROKEN_LINK_CSV_HEADER = [
  'Source URL',
  'Source Status',
  'Target URL',
  'Target Status',
  'Anchor',
  'Rel',
  'Type',
] as const;

/**
 * Stream every broken link (target 4xx/5xx) to a CSV file. Mirrors the
 * Broken Links tab grid; `internal` scopes the export the same way the
 * tab's sidebar filter does. Streamed row-by-row so a large set never
 * builds a big string in memory.
 */
export async function exportBrokenLinksToCsv(
  db: ProjectDb,
  filePath: string,
  options: { internal?: 'all' | 'internal' | 'external'; search?: string } = {},
): Promise<{ rowsWritten: number }> {
  let rowsWritten = 0;
  const header = BROKEN_LINK_CSV_HEADER.join(',') + '\n';

  const generator = async function* (): AsyncGenerator<string> {
    yield '﻿' + header;
    for (const row of db.iterateBrokenLinks(options.internal ?? 'all', options.search)) {
      const cells = [
        row.fromUrl,
        row.fromStatusCode,
        row.toUrl,
        row.toStatusCode,
        row.anchor,
        row.rel,
        row.isInternal ? 'internal' : 'external',
      ];
      rowsWritten++;
      yield cells.map(escapeCsv).join(',') + '\n';
    }
  };

  await pipeline(Readable.from(generator()), createWriteStream(filePath, { encoding: 'utf8' }));

  return { rowsWritten };
}
