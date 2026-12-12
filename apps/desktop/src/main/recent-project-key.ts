import path from 'node:path';

/**
 * Identity of a recent-projects entry. `resolve` unifies separators and
 * `..` segments — a path an MCP agent passes, or one typed by hand, can use
 * `/` on Windows — so the same file no longer shows up twice.
 *
 * - Windows compares paths case-insensitively.
 * - macOS keeps the case (a volume can be case-sensitive) but folds Unicode
 *   normalisation: APFS and HFS+ treat "ş" written as one code point (NFC)
 *   and as "s" + combining cedilla (NFD) as the same name, and the two
 *   spellings both reach the app — a dialog returns one, a Finder
 *   double-click or a drag the other — so one file showed up twice in
 *   Open Recent.
 * - Linux keeps the exact path: its file systems store names as bytes, so
 *   two normalisations really are two different files there.
 */
export function recentProjectKey(
  filePath: string,
  platform: NodeJS.Platform = process.platform,
): string {
  switch (platform) {
    case 'win32':
      return path.win32.resolve(filePath).toLowerCase();
    case 'darwin':
      return path.posix.resolve(filePath).normalize('NFC');
    case 'linux':
      return path.posix.resolve(filePath);
    default:
      return path.resolve(filePath);
  }
}
