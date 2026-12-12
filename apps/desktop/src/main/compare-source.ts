import { copyFile, rm } from 'node:fs/promises';
import { ProjectDb, detectProjectFormat, unpackProject } from '@freecrawl/db';
import { upgradeProjectOffThread } from './project-upgrade.js';

/** The other project of a Compare, opened from a private working copy. */
export interface CompareSource {
  db: ProjectDb;
  /** Close the database and delete the working copy. Never throws. */
  dispose: () => Promise<void>;
}

/** Thrown for a file that is neither a project archive nor a database. */
export class NotAProjectError extends Error {}

async function removeWorkingCopy(workingPath: string): Promise<void> {
  for (const suffix of ['', '-wal', '-shm', '.part']) {
    await rm(workingPath + suffix, { force: true }).catch(() => {
      /* still mapped on Windows — the startup sweep removes it */
    });
  }
}

/**
 * Open a project file to diff the current crawl against.
 *
 * A saved `.seoproject` is a compressed archive, not a database; opening
 * it directly failed with "file is not a database" for every project
 * saved by a current version. So the file is expanded (or, for a legacy
 * bare database, copied) into `workingPath`, brought to the current schema
 * off the main thread, and opened from there. The user's file is only ever
 * read: nothing is created next to it and nothing in it changes.
 */
export async function openCompareSource(
  filePath: string,
  workingPath: string,
): Promise<CompareSource> {
  const format = detectProjectFormat(filePath);
  if (format === 'unknown') throw new NotAProjectError(filePath);
  try {
    if (format === 'archive') {
      await unpackProject(filePath, workingPath);
    } else {
      await copyFile(filePath, workingPath);
    }
    // Off the main thread first; the writer-mode open below then has no
    // migration left to run (or runs it, if the upgrade worker could not
    // start). Writer mode is safe here: this is our own copy.
    await upgradeProjectOffThread(workingPath);
    const db = new ProjectDb(workingPath);
    return {
      db,
      dispose: async () => {
        try {
          db.close();
        } catch {
          /* already closed */
        }
        await removeWorkingCopy(workingPath);
      },
    };
  } catch (err) {
    await removeWorkingCopy(workingPath);
    throw err;
  }
}
