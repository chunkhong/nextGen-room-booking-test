import { useEffect, useMemo, useState } from 'react';
import { TestTubeDiagonal } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import * as api from '@/api/client';
import { useDashboard } from '@/context/DashboardContext';
import type { SelfTestTarget } from '@/types/api';
import type { TestRun } from '@/types';
import { SelfTestRow } from './SelfTestRow';

/**
 * Self-test panel: starts only the allow-listed local targets in dashboard/selftest.
 * They verify the execution engine; they never run Amway tests or access any environment.
 */
export function SelfTestPanel() {
  const { mode, health, runs, startSelfTest, cancelRun } = useDashboard();
  const [targets, setTargets] = useState<SelfTestTarget[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    if (mode === 'mock') return;
    api
      .getSelfTestTargets()
      .then(setTargets)
      .catch((e: unknown) => setLoadError(e instanceof Error ? e.message : String(e)));
  }, [mode]);

  // Latest self-test record per target (runs are newest first)
  const latest = useMemo(() => {
    const m = new Map<string, TestRun>();
    for (const r of runs) if (r.source === 'self-test' && r.targetId && !m.has(r.targetId)) m.set(r.targetId, r);
    return m;
  }, [runs]);

  const available = health?.execution.selfTestAvailable ?? false;

  const start = async (id: string) => {
    setStarting(true);
    await startSelfTest(id);
    setStarting(false);
  };

  return (
    <Card className="xl:col-span-2">
      <CardHeader>
        <div className="flex items-center gap-2">
          <TestTubeDiagonal className="h-4 w-4 text-muted-foreground" />
          <CardTitle>Execution engine self-test</CardTitle>
        </div>
        <CardDescription>
          Runs local fixtures from dashboard/selftest with an isolated Playwright config, or a local mock process. They
          never load the project playwright.config.ts or .env, never run Amway tests, and never access QA, Preprod or any
          remote service. One process runs at a time; further starts are queued.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {mode === 'mock' ? (
          <p className="text-sm text-muted-foreground">Self-tests are not available in Mock / Demo Mode.</p>
        ) : loadError ? (
          <p className="text-sm text-red-700">Could not load self-test targets: {loadError}</p>
        ) : !targets ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : (
          <>
            {!available && (
              <p className="mb-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
                Self-test files are missing on the backend; targets cannot be started.
              </p>
            )}
            <div className="divide-y rounded-md border">
              {targets.map((t) => (
                <SelfTestRow
                  key={t.id}
                  target={t}
                  last={latest.get(t.id)}
                  canStart={available && !starting}
                  onStart={(id) => void start(id)}
                  onCancel={(id) => void cancelRun(id)}
                />
              ))}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
