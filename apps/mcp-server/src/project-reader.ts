/**
 * The read-only project handle behind every query and report tool.
 *
 * A live database (the desktop window's, a headless session's, one the CLI is
 * crawling into) is opened in place. A project saved by the app is a
 * compressed archive, and one saved by an old version has an old schema;
 * both are expanded into a private temporary copy and read from there. The
 * user's file is never written to.
 *
 * Tools can overlap, so a handle that was replaced stays open until the last
 * tool using it is done.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ProjectDb,
  detectProjectFormat,
  projectNeedsUpgrade,
  unpackProject,
  upgradeProjectFile,
} from '@freecrawl/db';

interface Handle {
  source: string;
  stamp: string;
  db: ProjectDb;
  tempPath: string | null;
  users: number;
  retired: boolean;
}

export interface ReadLease {
  db: ProjectDb;
  release: () => void;
}

const TEMP_PREFIX = 'freecrawl-mcp-';
const SIDECARS = ['', '-wal', '-shm'];

/**
 * Identity of the file behind a handle. A live database only has to be the
 * same file: the app deletes and recreates it. A copy also goes stale when
 * its source is saved again.
 */
function stampOf(source: string, copied: boolean): string {
  const st = fs.statSync(source, { bigint: true });
  return copied ? `${st.ino}:${st.mtimeNs}:${st.size}` : `${st.ino}`;
}

function removeFile(file: string): void {
  for (const suffix of SIDECARS) {
    try {
      fs.rmSync(file + suffix, { force: true });
    } catch {
      /* swept by a later start */
    }
  }
}

/** Delete copies left by servers that were killed. */
function sweepTempCopies(): void {
  try {
    for (const name of fs.readdirSync(os.tmpdir())) {
      const pid = Number(new RegExp(`^${TEMP_PREFIX}(\\d+)-`).exec(name)?.[1]);
      if (!pid) continue;
      try {
        process.kill(pid, 0);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ESRCH') {
          fs.rmSync(path.join(os.tmpdir(), name), { force: true });
        }
      }
    }
  } catch {
    /* best-effort */
  }
}

export class ProjectReader {
  private current: Handle | null = null;
  private tail: Promise<unknown> = Promise.resolve();
  private copies = 0;

  constructor() {
    sweepTempCopies();
    process.on('exit', () => {
      if (this.current) this.dispose(this.current);
    });
  }

  /** The project the last read came from, or null when none is open. */
  get openPath(): string | null {
    return this.current?.source ?? null;
  }

  /**
   * Borrow a handle on `source`, (re)opening it when needed. When that fails
   * the previous handle stays as it was.
   */
  acquire(source: string): Promise<ReadLease> {
    const run = this.tail.then(async () => {
      const handle = await this.ensure(source);
      handle.users += 1;
      let released = false;
      return {
        db: handle.db,
        release: () => {
          if (released) return;
          released = true;
          handle.users -= 1;
          if (handle.retired && handle.users === 0) this.dispose(handle);
        },
      };
    });
    // One open at a time: two tools asking for the same archive must not
    // unpack it twice.
    this.tail = run.catch(() => undefined);
    return run;
  }

  /** Let go of the open project. */
  close(): void {
    const handle = this.current;
    this.current = null;
    if (handle) this.retire(handle);
  }

  private async ensure(source: string): Promise<Handle> {
    const open = this.current;
    if (!fs.existsSync(source)) {
      throw new Error(
        `Project file does not exist: ${source}\n` +
          'If the desktop app is open, it may be running in RAM-only storage ' +
          'mode, which keeps the project in memory and never writes this file. ' +
          'Switch to Disk mode in Settings → Storage, use Save As and point at ' +
          'the saved file with set_project, or create an isolated headless ' +
          'session with session_create.',
      );
    }
    if (
      open?.source === source &&
      open.stamp === stampOf(source, open.tempPath !== null)
    ) {
      return open;
    }
    const next = await this.open(source);
    this.current = next;
    if (open) this.retire(open);
    return next;
  }

  private async open(source: string): Promise<Handle> {
    const format = detectProjectFormat(source);
    // A database that was only just created can still be empty on disk.
    if (format === 'unknown' && fs.statSync(source).size > 0) {
      throw new Error(`Not a FreeCrawl project: ${source}`);
    }
    if (format !== 'archive' && !projectNeedsUpgrade(source)) {
      return this.handle(source, null, stampOf(source, false));
    }
    const tempPath = path.join(os.tmpdir(), `${TEMP_PREFIX}${process.pid}-${++this.copies}.seoproject`);
    const stamp = stampOf(source, true);
    try {
      if (format === 'archive') {
        await unpackProject(source, tempPath);
      } else {
        for (const suffix of ['', '-wal']) {
          if (fs.existsSync(source + suffix)) {
            await fs.promises.copyFile(source + suffix, tempPath + suffix);
          }
        }
      }
      upgradeProjectFile(tempPath);
      return this.handle(source, tempPath, stamp);
    } catch (err) {
      removeFile(tempPath);
      throw err;
    }
  }

  private handle(source: string, tempPath: string | null, stamp: string): Handle {
    const db = new ProjectDb(tempPath ?? source, { readOnly: true });
    return { source, stamp, db, tempPath, users: 0, retired: false };
  }

  private retire(handle: Handle): void {
    handle.retired = true;
    if (handle.users === 0) this.dispose(handle);
  }

  private dispose(handle: Handle): void {
    try {
      handle.db.close();
    } catch {
      /* already closed */
    }
    if (handle.tempPath) removeFile(handle.tempPath);
  }
}
