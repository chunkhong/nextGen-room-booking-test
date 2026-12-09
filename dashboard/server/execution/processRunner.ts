import { spawn, type ChildProcess } from 'node:child_process';
import type { LaunchPlan } from './validateArgs';

/**
 * Spawns one child process for a validated LaunchPlan.
 *  - shell: false, executable = absolute Node path, args passed as an array (no string parsing).
 *  - Environment: only an explicit allowlist of OS variables is passed through. Nothing from the
 *    Dashboard process or from .env is forwarded (secrets, BASE_URL, credentials, ...).
 *  - Timeout: the whole process tree is killed when timeoutMs is exceeded.
 *  - Output: stdout / stderr are streamed line by line and capped to protect memory.
 */

/** OS variables a Node / Playwright child needs to start on Windows / POSIX. Nothing else. */
const ENV_ALLOWLIST = [
  'PATH', 'Path', 'PATHEXT', 'SystemRoot', 'SYSTEMROOT', 'windir', 'ComSpec', 'TEMP', 'TMP', 'TMPDIR',
  'USERPROFILE', 'HOME', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA', 'ProgramData',
  'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS', 'LANG', 'LC_ALL',
];

const MAX_LINE_LENGTH = 4_000;
export const MAX_LOG_LINES = 5_000;

export interface ProcessHandlers {
  onLine: (stream: 'stdout' | 'stderr', line: string) => void;
  onExit: (result: ProcessResult) => void;
}

export interface ProcessResult {
  exitCode: number | null;
  signal: string | null;
  timedOut: boolean;
  killedByCancel: boolean;
  spawnError: string | null;
  truncatedLines: number;
}

export interface RunningProcess {
  pid: number | undefined;
  cancel: () => void;
}

export function buildChildEnv(extra: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const k of ENV_ALLOWLIST) if (process.env[k] !== undefined) env[k] = process.env[k];
  // Playwright must not try to open an HTML report or prompt
  env.CI = '1';
  env.PLAYWRIGHT_HTML_OPEN = 'never';
  env.FORCE_COLOR = '0';
  return { ...env, ...extra };
}

function killTree(child: ChildProcess): void {
  if (child.pid === undefined || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    // taskkill is resolved from SystemRoot (not PATH); pid is a number from the OS
    const taskkill = `${process.env.SystemRoot ?? 'C:\\Windows'}\\System32\\taskkill.exe`;
    spawn(taskkill, ['/PID', String(child.pid), '/T', '/F'], { shell: false, windowsHide: true, stdio: 'ignore' });
  } else {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      child.kill('SIGKILL');
    }
  }
}

export function startProcess(plan: LaunchPlan, extraEnv: Record<string, string>, h: ProcessHandlers): RunningProcess {
  let timedOut = false;
  let killedByCancel = false;
  let lines = 0;
  let truncatedLines = 0;
  let finished = false;

  const child = spawn(plan.executable, plan.args, {
    cwd: plan.cwd,
    env: buildChildEnv(extraEnv),
    shell: false,
    windowsHide: true,
    detached: process.platform !== 'win32', // own process group so the tree can be killed on POSIX
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const pump = (stream: 'stdout' | 'stderr') => {
    let buf = '';
    child[stream]?.setEncoding('utf8');
    child[stream]?.on('data', (chunk: string) => {
      buf += chunk;
      let idx: number;
      while ((idx = buf.search(/\r?\n/)) >= 0) {
        const line = buf.slice(0, idx);
        buf = buf.slice(buf[idx] === '\r' ? idx + 2 : idx + 1);
        emit(stream, line);
      }
    });
    child[stream]?.on('end', () => buf && emit(stream, buf));
  };
  const emit = (stream: 'stdout' | 'stderr', line: string) => {
    if (lines >= MAX_LOG_LINES) {
      truncatedLines++;
      return;
    }
    lines++;
    h.onLine(stream, line.length > MAX_LINE_LENGTH ? `${line.slice(0, MAX_LINE_LENGTH)} …[truncated]` : line);
  };
  pump('stdout');
  pump('stderr');

  const timer = setTimeout(() => {
    timedOut = true;
    killTree(child);
  }, plan.timeoutMs);

  const finish = (exitCode: number | null, signal: string | null, spawnError: string | null) => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    h.onExit({ exitCode, signal, timedOut, killedByCancel, spawnError, truncatedLines });
  };

  child.on('error', (err) => finish(null, null, err.message));
  child.on('close', (code, signal) => finish(code, signal, null));

  return {
    pid: child.pid,
    cancel: () => {
      if (finished) return;
      killedByCancel = true;
      killTree(child);
    },
  };
}
