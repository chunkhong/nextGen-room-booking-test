import { execFile } from 'node:child_process';

/**
 * OS process snapshot / kill helpers (Windows: Win32_Process via PowerShell; POSIX: ps).
 * Fixed executables and arguments, no shell, nothing is taken from requests.
 * A process is identified by pid + start time, so a re-used pid is never killed by mistake.
 */

export interface ProcInfo {
  pid: number;
  ppid: number;
  /** ISO start time ('' if unknown) */
  started: string;
  name: string;
}

const SYSTEM_ROOT = process.env.SystemRoot ?? 'C:\\Windows';
const POWERSHELL = `${SYSTEM_ROOT}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;
const TASKKILL = `${SYSTEM_ROOT}\\System32\\taskkill.exe`;
const PS_SCRIPT =
  "Get-CimInstance Win32_Process | ForEach-Object { '{0}|{1}|{2:yyyy-MM-ddTHH:mm:ss.fffzzz}|{3}' -f $_.ProcessId,$_.ParentProcessId,$_.CreationDate,$_.Name }";
/** Start times may differ slightly between snapshots / the spawn timestamp */
const START_TOLERANCE_MS = 2_000;

function run(file: string, args: string[]): Promise<string> {
  return new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, timeout: 20_000, maxBuffer: 16 * 1024 * 1024 }, (_err, stdout) =>
      resolve(String(stdout ?? '')),
    );
  });
}

function parseWin(out: string): ProcInfo[] {
  const list: ProcInfo[] = [];
  for (const line of out.split(/\r?\n/)) {
    const [pid, ppid, started, ...name] = line.trim().split('|');
    if (!/^\d+$/.test(pid ?? '') || !/^\d+$/.test(ppid ?? '')) continue;
    const t = Date.parse(started ?? '');
    list.push({ pid: Number(pid), ppid: Number(ppid), started: Number.isNaN(t) ? '' : new Date(t).toISOString(), name: name.join('|') });
  }
  return list;
}

function parsePosix(out: string): ProcInfo[] {
  const list: ProcInfo[] = [];
  for (const line of out.split('\n')) {
    const p = line.trim().split(/\s+/);
    if (p.length < 8 || !/^\d+$/.test(p[0]) || !/^\d+$/.test(p[1])) continue;
    const t = Date.parse(p.slice(2, 7).join(' '));
    list.push({ pid: Number(p[0]), ppid: Number(p[1]), started: Number.isNaN(t) ? '' : new Date(t).toISOString(), name: p.slice(7).join(' ') });
  }
  return list;
}

export async function listProcesses(): Promise<ProcInfo[]> {
  if (process.platform === 'win32') return parseWin(await run(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', PS_SCRIPT]));
  return parsePosix(await run('/bin/ps', ['-A', '-o', 'pid=,ppid=,lstart=,comm=']));
}

const startMs = (p: Pick<ProcInfo, 'started'>) => (p.started ? Date.parse(p.started) : NaN);

/** Same process = same pid and (if both are known) the same start time */
export function sameProcess(a: ProcInfo, b: Pick<ProcInfo, 'pid' | 'started'>): boolean {
  if (a.pid !== b.pid) return false;
  const x = startMs(a);
  const y = startMs(b);
  return Number.isNaN(x) || Number.isNaN(y) || Math.abs(x - y) <= START_TOLERANCE_MS;
}

/**
 * All descendants of the given roots. A child must have started after its parent, which guards
 * against Windows keeping the ParentProcessId of an exited parent whose pid was later re-used.
 */
export function descendantsOf(all: ProcInfo[], roots: Array<Pick<ProcInfo, 'pid' | 'started'>>): ProcInfo[] {
  const found = new Map<number, ProcInfo>();
  const queue = [...roots];
  while (queue.length) {
    const parent = queue.shift()!;
    const ps = startMs(parent);
    for (const c of all) {
      if (c.ppid !== parent.pid || c.pid === parent.pid || found.has(c.pid)) continue;
      const cs = startMs(c);
      if (!Number.isNaN(ps) && !Number.isNaN(cs) && cs + START_TOLERANCE_MS < ps) continue;
      found.set(c.pid, c);
      queue.push(c);
    }
  }
  return [...found.values()];
}

/** Force-kill the given processes (and, on Windows, their remaining children). */
export async function killProcesses(procs: ProcInfo[]): Promise<void> {
  if (procs.length === 0) return;
  if (process.platform === 'win32') {
    await run(TASKKILL, [...procs.flatMap((p) => ['/PID', String(p.pid)]), '/T', '/F']);
    return;
  }
  for (const p of procs) {
    try {
      process.kill(p.pid, 'SIGKILL');
    } catch {
      // already gone
    }
  }
}

export const label = (p: ProcInfo) => `${p.name || 'process'} (${p.pid})`;
