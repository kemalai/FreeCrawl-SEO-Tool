import { execFile } from 'node:child_process';
import { freemem, totalmem } from 'node:os';

/**
 * Memory the system can still hand to applications, in bytes — what the
 * status bar's "Sys Free", the Settings memory row and the capacity
 * estimate mean.
 *
 * - Windows: `os.freemem()` is `ullAvailPhys` (free + standby list), which
 *   is exactly that.
 * - Linux: `os.freemem()` reads `MemAvailable` from /proc/meminfo, ditto.
 * - macOS: `os.freemem()` counts only *free pages*. macOS keeps almost all
 *   idle memory as inactive / file-backed cache, so free pages sit at
 *   50–400 MB on a healthy 8 GB Mac with half its memory available — the
 *   status bar showed red and told users to pause crawls that had
 *   gigabytes to spare. Neither Node nor Electron exposes anything better
 *   (`process.getSystemMemoryInfo().free` is the same free-page count), so
 *   this asks the kernel for `kern.memorystatus_level`: the percentage of
 *   memory available, the figure `memory_pressure` reports and the one
 *   macOS itself acts on. `sysctl` ships with every macOS at a fixed path
 *   and is called without a shell, at most once per refresh interval, off
 *   the hot path; until its first answer (or if it ever fails) the value
 *   falls back to `os.freemem()`.
 */

const DARWIN_REFRESH_MS = 5_000;
const SYSCTL = '/usr/sbin/sysctl';

let darwinLevel: number | null = null;
let darwinCheckedAt = 0;
let darwinInFlight = false;

/** Parse `sysctl -n kern.memorystatus_level` output: an integer 0–100. */
export function parseMemoryStatusLevel(stdout: string): number | null {
  const n = Number.parseInt(stdout.trim(), 10);
  return Number.isInteger(n) && n >= 0 && n <= 100 ? n : null;
}

function refreshDarwinLevel(): void {
  if (darwinInFlight) return;
  darwinInFlight = true;
  darwinCheckedAt = Date.now();
  execFile(SYSCTL, ['-n', 'kern.memorystatus_level'], { timeout: 2_000 }, (err, stdout) => {
    darwinInFlight = false;
    darwinLevel = err ? null : parseMemoryStatusLevel(String(stdout));
  });
}

export function systemAvailableMemory(): number {
  switch (process.platform) {
    case 'darwin': {
      if (Date.now() - darwinCheckedAt >= DARWIN_REFRESH_MS) refreshDarwinLevel();
      return darwinLevel === null ? freemem() : Math.round((totalmem() * darwinLevel) / 100);
    }
    case 'win32':
    case 'linux':
      return freemem();
    default:
      return freemem();
  }
}

// Ask once at load so the first status-bar tick already has the real value.
if (process.platform === 'darwin') refreshDarwinLevel();
