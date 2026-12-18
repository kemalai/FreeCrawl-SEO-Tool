/**
 * The PATH the user's terminal has.
 *
 * An app started from Finder or a Linux desktop launcher gets a minimal PATH
 * (on macOS `/usr/bin:/bin:/usr/sbin:/sbin`), so `npx`, `node` and `uvx`
 * installed with Homebrew, nvm, Volta or pipx are not found, although the
 * same command works in the user's terminal. Those tools add themselves to
 * PATH in the shell's startup files; running the shell is the only way to
 * learn what they did, there is no system or Electron API for it.
 *
 * Windows keeps PATH in the registry and gives it to every program, so
 * nothing is run there.
 *
 * Electron-free so it can be tested directly.
 */
import { execFile } from 'node:child_process';
import { homedir, userInfo } from 'node:os';
import { delimiter, join } from 'node:path';

const MARK = '__FREECRAWL_ENV__';
/** A startup file can wait for input or the network. */
const SHELL_TIMEOUT_MS = 5_000;

/** The PATH in `env` output printed between two marks; startup files may
 *  print their own text around it. */
export function parseShellPath(stdout: string): string | null {
  const body = stdout.split(MARK)[1];
  if (body === undefined) return null;
  return /^PATH=(.+)$/m.exec(body)?.[1]?.trim() || null;
}

/** PATH lists joined in order, each folder once. */
export function mergePaths(...lists: (string | null | undefined)[]): string {
  const dirs = lists.flatMap((list) => (list ?? '').split(delimiter)).filter(Boolean);
  return [...new Set(dirs)].join(delimiter);
}

/** Where installers put commands when the shell could not be asked. */
function commonDirs(): string {
  const home = homedir();
  return [
    ...(process.platform === 'darwin' ? ['/opt/homebrew/bin'] : []),
    '/usr/local/bin',
    join(home, '.local', 'bin'),
    join(home, '.volta', 'bin'),
    join(home, '.bun', 'bin'),
    join(home, '.cargo', 'bin'),
  ].join(delimiter);
}

function loginShell(): string {
  if (process.env['SHELL']) return process.env['SHELL'];
  try {
    const { shell } = userInfo();
    if (shell) return shell;
  } catch {
    /* no passwd entry */
  }
  return '/bin/sh';
}

function askShell(): Promise<string | null> {
  return new Promise((resolve) => {
    try {
      // Interactive, because nvm and friends are set up in `.zshrc` /
      // `.bashrc`, which a plain login shell does not read.
      const child = execFile(
        loginShell(),
        ['-ilc', `echo ${MARK}; /usr/bin/env; echo ${MARK}`],
        {
          timeout: SHELL_TIMEOUT_MS,
          killSignal: 'SIGKILL',
          maxBuffer: 4 * 1024 * 1024,
          // Keep oh-my-zsh from updating itself or starting tmux.
          env: { ...process.env, DISABLE_AUTO_UPDATE: 'true', ZSH_TMUX_AUTOSTART: 'false' },
        },
        // The output counts even when a startup file ended the shell with an error.
        (_err, stdout) => resolve(parseShellPath(String(stdout))),
      );
      child.stdin?.on('error', () => undefined);
      child.stdin?.end();
    } catch {
      resolve(null);
    }
  });
}

let cached: Promise<string> | null = null;

/** PATH for programs the user names by command. */
export function userPath(): Promise<string> {
  if (process.platform === 'win32') return Promise.resolve(process.env['PATH'] ?? '');
  // macOS and Linux (and any other POSIX system).
  cached ??= askShell().then((shellPath) =>
    mergePaths(shellPath, process.env['PATH'], commonDirs()),
  );
  return cached;
}

/** Ask the shell again next time: the user may have just installed the
 *  command that was missing. */
export function forgetUserPath(): void {
  cached = null;
}
