import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import type { BridgeDatabases, BridgeDiscoveryFile } from '@freecrawl/shared-types';

/**
 * Locate the desktop app's `userData` directory (and the
 * `projects/default.seoproject` inside it) without depending on Electron.
 *
 * Electron names that directory after `app.name`, which depends on the
 * version and on what is already on disk (see `app.setName` in
 * `apps/desktop/src/main/index.ts`):
 *   - `@freecrawl/desktop` (`apps/desktop/package.json`'s `name`): every
 *     version before v1.1.8, and later ones wherever that folder exists
 *   - `FreeCrawl SEO Tool`: v1.1.8, and fresh installs after it
 * Installed and from-source (`npm run dev`) runs behave the same.
 *
 * It sits under the per-platform appData root:
 *   - Windows: %APPDATA%
 *   - macOS:   ~/Library/Application Support
 *   - Linux:   $XDG_CONFIG_HOME or ~/.config
 *
 * Anyone who ran v1.1.8 after an earlier version has both directories, so
 * `userDataDir()` picks the one the running app is using.
 * `FREECRAWL_USER_DATA_DIR` overrides the lookup entirely.
 */

/** The fresh-install name first, then the workspace id. */
const APP_DIR_NAMES = ['FreeCrawl SEO Tool', '@freecrawl/desktop'] as const;
const PROJECT_FILENAME = 'default.seoproject';
const DISCOVERY_FILENAME = 'mcp-bridge.json';

function appDataRoot(): string {
  const home = os.homedir();
  if (process.platform === 'win32') {
    return process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
  }
  if (process.platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support');
  }
  // Linux (and any other POSIX desktop Electron supports).
  return process.env.XDG_CONFIG_HOME || path.join(home, '.config');
}

/**
 * Every directory the desktop app's `userData` may be, most likely first.
 * A non-empty `FREECRAWL_USER_DATA_DIR` replaces the list.
 */
export function userDataCandidates(): string[] {
  const override = process.env.FREECRAWL_USER_DATA_DIR?.trim();
  if (override) return [path.resolve(override)];
  const root = appDataRoot();
  return APP_DIR_NAMES.map((name) => path.join(root, name));
}

function mtimeMs(file: string): number | null {
  try {
    return fs.statSync(file).mtimeMs;
  } catch {
    return null;
  }
}

/**
 * The discovery file in `dir`, or null unless it names a process that is
 * still alive. The app deletes the file when it quits, but a crash leaves it
 * behind.
 */
function liveDiscovery(dir: string): Partial<BridgeDiscoveryFile> | null {
  let file: Partial<BridgeDiscoveryFile> | null;
  try {
    file = JSON.parse(
      fs.readFileSync(path.join(dir, DISCOVERY_FILENAME), 'utf8'),
    ) as Partial<BridgeDiscoveryFile> | null;
  } catch {
    return null;
  }
  return isProcessAlive(file?.pid) ? file : null;
}

export function isProcessAlive(pid: unknown): boolean {
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0); // signal 0: existence check only, on every platform
    return true;
  } catch (err) {
    // EPERM: the process exists but belongs to someone else.
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** The candidate whose `file` was modified most recently, among those `accept` keeps. */
function newestWith(
  dirs: string[],
  file: string,
  accept: (dir: string) => boolean = () => true,
): string | null {
  let best: string | null = null;
  let bestMtime = -Infinity;
  for (const dir of dirs) {
    const mtime = mtimeMs(path.join(dir, file));
    if (mtime === null || mtime <= bestMtime || !accept(dir)) continue;
    best = dir;
    bestMtime = mtime;
  }
  return best;
}

/**
 * Resolve the Electron `userData` directory the desktop app uses. The
 * MCP bridge's discovery file (`mcp-bridge.json`) lives here too, so
 * the bridge client re-uses this helper rather than duplicating the
 * per-platform logic. Re-evaluated on every call, so starting an app that
 * uses the other directory re-targets without restarting the MCP server.
 */
export function userDataDir(): string {
  const dirs = userDataCandidates();
  const [first] = dirs;
  if (first === undefined) throw new Error('No userData candidates');
  if (dirs.length === 1) return first;
  return (
    // 1. The app that is running now.
    newestWith(dirs, DISCOVERY_FILENAME, (dir) => liveDiscovery(dir) !== null) ??
    // 2. Not running: the one whose default project changed last.
    newestWith(dirs, path.join('projects', PROJECT_FILENAME)) ??
    // 3. Neither has data yet: whichever exists, else the installed release.
    dirs.find((dir) => fs.existsSync(dir)) ??
    first
  );
}

/**
 * The databases the running app has open, or null when it is not running.
 * The fields are missing when the app is v1.1.8 or older.
 */
export function openDatabases(): Partial<BridgeDatabases> | null {
  return liveDiscovery(userDataDir());
}

/** `FREECRAWL_PROJECT`: always wins — handy for headless testing or pointing
 *  at a non-default project. */
function projectOverride(): string | null {
  return process.env.FREECRAWL_PROJECT?.trim() || null;
}

/**
 * True when the project open in the desktop window is in memory only. There
 * is no file to read then, but an old `default.seoproject` can still be
 * there: the app removes it, which Windows refuses while any MCP server has
 * it open.
 */
export function isDefaultProjectInMemory(): boolean {
  return projectOverride() === null && openDatabases()?.dbPath === null;
}

export function defaultProjectPath(): string {
  const override = projectOverride();
  if (override !== null) return override;
  // A project opened in the desktop window lives in a working copy of its
  // own. `default.seoproject` then still holds the previous unsaved crawl, or
  // nothing.
  const dir = userDataDir();
  return liveDiscovery(dir)?.dbPath ?? path.join(dir, 'projects', PROJECT_FILENAME);
}

/** The app's own working copies, which it deletes when they are done with. */
const WORKING_COPY = /^(work|agent|window)-/i;

export function listProjectFiles(): string[] {
  const dir = path.dirname(defaultProjectPath());
  try {
    return fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.seoproject') && !WORKING_COPY.test(f))
      .map((f) => path.join(dir, f));
  } catch {
    return [];
  }
}
