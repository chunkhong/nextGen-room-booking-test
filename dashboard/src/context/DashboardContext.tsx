import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import * as api from '@/api/client';
import { API_MODE, type ApiMode } from '@/api/mode';
import { SUPPORTED_ENVIRONMENT, type Environment, type TestModule, type TestRun } from '@/types';
import type { HealthResponse, ModulesResponse } from '@/types/api';

export type ScanMeta = Omit<ModulesResponse, 'modules'>;

interface DashboardContextValue {
  /** api = connected to dashboard/server; mock = UI demo only, no data */
  mode: ApiMode;
  environment: Environment;
  setEnvironment: (env: Environment) => void;
  health: HealthResponse | null;
  modules: TestModule[];
  scan: ScanMeta | null;
  runs: TestRun[];
  loading: boolean;
  error: string | null;
  /** True while at least one run is queued or running (auto-refresh is active) */
  live: boolean;
  refresh: () => Promise<void>;
  startRuns: (moduleIds: string[]) => Promise<TestRun[]>;
  startSelfTest: (targetId: string) => Promise<TestRun | null>;
  cancelRun: (runId: string) => Promise<void>;
}

const DashboardContext = createContext<DashboardContextValue | null>(null);

const ENV_KEY = 'pw-dashboard.environment';
const POLL_MS = 1500;

/** Only QA is supported; any stored value is ignored */
function initialEnvironment(): Environment {
  localStorage.setItem(ENV_KEY, SUPPORTED_ENVIRONMENT);
  return SUPPORTED_ENVIRONMENT;
}

function errorText(e: unknown): string {
  const details = e instanceof api.ApiError && e.details.length ? ` — ${e.details.join('; ')}` : '';
  return (e instanceof Error ? e.message : String(e)) + details;
}

export function DashboardProvider({ children }: { children: ReactNode }) {
  const [environment] = useState<Environment>(initialEnvironment);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [modules, setModules] = useState<TestModule[]>([]);
  const [scan, setScan] = useState<ScanMeta | null>(null);
  const [runs, setRuns] = useState<TestRun[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const prevStatus = useRef(new Map<string, string>());

  const refresh = useCallback(async () => {
    if (API_MODE === 'mock') {
      // Demo mode: no backend, no invented data
      setLoading(false);
      setError(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [h, m, r] = await Promise.all([api.getHealth(), api.getModules(), api.getRuns()]);
      const { modules: list, ...meta } = m;
      setHealth(h);
      setModules(list);
      setScan(meta);
      setRuns(r);
    } catch (e) {
      // Never fall back to invented data: clear everything and show the error
      setHealth(null);
      setModules([]);
      setScan(null);
      setRuns([]);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const live = runs.some((r) => r.status === 'queued' || r.status === 'running');

  // Auto-refresh run history and execution status while any run is queued or running
  useEffect(() => {
    if (API_MODE === 'mock' || !live) return;
    const timer = setInterval(async () => {
      try {
        const [r, h] = await Promise.all([api.getRuns(), api.getHealth()]);
        setRuns(r);
        setHealth(h);
      } catch {
        // keep the last data; the next successful poll or a manual refresh updates it
      }
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [live]);

  // Notify when an executed run finishes
  useEffect(() => {
    const prev = prevStatus.current;
    for (const r of runs) {
      const before = prev.get(r.id);
      if ((before === 'queued' || before === 'running') && r.status !== 'queued' && r.status !== 'running') {
        const msg = `${r.id} finished: ${r.status.toUpperCase()}`;
        if (r.status === 'passed' || r.status === 'skipped') toast.success(msg, { description: r.moduleName });
        else if (r.status === 'cancelled') toast.warning(msg, { description: r.moduleName });
        else toast.error(msg, { description: r.errorDetails ?? r.moduleName });
      }
    }
    prevStatus.current = new Map(runs.map((r) => [r.id, r.status]));
  }, [runs]);

  const setEnvironment = useCallback((env: Environment) => {
    if (env !== SUPPORTED_ENVIRONMENT) {
      toast.error(`${env} is not supported`, { description: 'The Dashboard only supports QA.' });
    }
  }, []);

  const startRuns = useCallback(
    async (moduleIds: string[]) => {
      if (API_MODE === 'mock') {
        toast.error('Runs cannot be submitted in Mock / Demo Mode');
        return [];
      }
      try {
        const created = await api.runTests({ moduleIds, environment, mode: 'dry-run' });
        setRuns((prev) => [...[...created].reverse(), ...prev]);
        toast.success(`Created ${created.length} dry-run record${created.length === 1 ? '' : 's'} (${environment})`, {
          description: 'No process was started. Only the launch plan was validated.',
        });
        return created;
      } catch (e) {
        toast.error('Dry-run failed', { description: errorText(e) });
        return [];
      }
    },
    [environment],
  );

  const startSelfTest = useCallback(async (targetId: string) => {
    if (API_MODE === 'mock') {
      toast.error('Self-tests cannot be started in Mock / Demo Mode');
      return null;
    }
    try {
      const run = await api.runSelfTest(targetId);
      setRuns((prev) => [run, ...prev]);
      toast.info(`${run.id} queued`, { description: `Self-test: ${run.moduleName}` });
      return run;
    } catch (e) {
      toast.error('Self-test could not be started', { description: errorText(e) });
      return null;
    }
  }, []);

  const cancelRun = useCallback(async (runId: string) => {
    try {
      const run = await api.cancelRun(runId);
      setRuns((prev) => prev.map((r) => (r.id === run.id ? run : r)));
      toast.warning(`Cancel requested for ${runId}`);
    } catch (e) {
      toast.error('Cancel failed', { description: errorText(e) });
    }
  }, []);

  const value = useMemo<DashboardContextValue>(
    () => ({
      mode: API_MODE,
      environment,
      setEnvironment,
      health,
      modules,
      scan,
      runs,
      loading,
      error,
      live,
      refresh,
      startRuns,
      startSelfTest,
      cancelRun,
    }),
    [environment, setEnvironment, health, modules, scan, runs, loading, error, live, refresh, startRuns, startSelfTest, cancelRun],
  );

  return <DashboardContext.Provider value={value}>{children}</DashboardContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useDashboard(): DashboardContextValue {
  const ctx = useContext(DashboardContext);
  if (!ctx) throw new Error('useDashboard must be used inside <DashboardProvider>');
  return ctx;
}
