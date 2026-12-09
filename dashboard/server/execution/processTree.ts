import { descendantsOf, killProcesses, label, listProcesses, sameProcess, type ProcInfo } from './processList';

/**
 * Process-tree tracking for executed runs (Playwright CLI -> test workers -> browsers).
 *
 * The tracker snapshots the descendants of the run's root process while it is active. When the
 * run ends (normal exit, timeout or cancel) every tracked process that is still alive is killed
 * and the result is verified, so no browser or worker is left running after a run.
 */

export type { ProcInfo } from './processList';

export interface CleanupResult {
  /** Processes tracked for the run (root + descendants) */
  tracked: number;
  /** Processes still alive after the run ended that the Dashboard had to kill */
  killed: number;
  /** Processes still alive after the kill attempt (should be 0) */
  remaining: number;
  killedNames: string[];
  remainingNames: string[];
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Kill those of `procs` that are still alive (matched by pid + start time) and verify. */
export async function cleanupProcesses(procs: ProcInfo[]): Promise<CleanupResult> {
  const alive = (all: ProcInfo[]) => procs.filter((t) => all.some((p) => sameProcess(p, t)));
  const survivors = alive(await listProcesses());
  let remaining: ProcInfo[] = [];
  if (survivors.length) {
    await killProcesses(survivors);
    await sleep(1_000);
    remaining = alive(await listProcesses());
  }
  return {
    tracked: procs.length,
    killed: survivors.length - remaining.length,
    remaining: remaining.length,
    killedNames: survivors.filter((s) => !remaining.includes(s)).map(label),
    remainingNames: remaining.map(label),
  };
}

export class ProcessTracker {
  private seen = new Map<number, ProcInfo>();
  private timer: NodeJS.Timeout | null = null;
  private busy = false;
  readonly root: ProcInfo;

  constructor(rootPid: number, spawnedAt: number) {
    this.root = { pid: rootPid, ppid: process.pid, started: new Date(spawnedAt).toISOString(), name: 'node' };
  }

  /** Records the current descendants of the root and of every descendant seen before. */
  async snapshot(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const all = await listProcesses();
      const r = all.find((p) => sameProcess(p, this.root));
      if (r) {
        this.root.started = r.started || this.root.started;
        this.root.name = r.name;
      }
      for (const d of descendantsOf(all, [this.root, ...this.seen.values()])) {
        if (!this.seen.has(d.pid)) this.seen.set(d.pid, d);
      }
    } finally {
      this.busy = false;
    }
  }

  start(intervalMs: number): void {
    void this.snapshot();
    this.timer = setInterval(() => void this.snapshot(), intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Root + every descendant seen so far (persisted in the run record for crash recovery) */
  tracked(): ProcInfo[] {
    return [this.root, ...this.seen.values()];
  }

  /** Call after the root process has exited: kills every tracked process that is still alive. */
  async cleanup(): Promise<CleanupResult> {
    this.stop();
    while (this.busy) await sleep(100);
    await this.snapshot();
    await sleep(500); // processes that are already shutting down get a moment to exit on their own
    return cleanupProcesses(this.tracked());
  }
}
