import { Link } from 'react-router-dom';
import { CheckCircle2, FileCheck2, FlaskConical, ListChecks, MinusCircle, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { StatCard } from '@/components/common/StatCard';
import { CardsSkeleton, EmptyState, ErrorState, TableSkeleton } from '@/components/common/PageStates';
import { SafetyBadge } from '@/components/modules/SafetyBadge';
import { RunsTable } from '@/components/runs/RunsTable';
import { useDashboard } from '@/context/DashboardContext';
import { aggregate, runsForEnv } from '@/lib/runs';

export default function OverviewPage() {
  const { modules, runs, loading, error, refresh, environment, mode } = useDashboard();

  if (error) return <ErrorState message={error} onRetry={() => void refresh()} />;

  const envRuns = runsForEnv(runs, environment);
  const realRuns = envRuns.filter((r) => r.source === 'real');
  const dryRuns = envRuns.filter((r) => r.source === 'dry-run');
  const selfTests = envRuns.filter((r) => r.source === 'self-test');
  // Passed / failed / skipped totals count REAL runs only; self-tests and dry-runs are excluded
  const totals = aggregate(realRuns);
  const totalCases = modules.reduce((n, m) => n + m.testCases.length, 0);
  const noReal = realRuns.length === 0;
  const noRealHint = 'No real test results yet';

  return (
    <>
      {loading ? (
        <CardsSkeleton count={6} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-6">
          <StatCard
            label="Test Modules"
            value={modules.length}
            icon={FlaskConical}
            hint={`${totalCases} test declarations (static analysis)`}
          />
          <StatCard
            label="Real Runs"
            value={realRuns.length}
            icon={ListChecks}
            hint={`${environment} · real execution is disabled`}
          />
          <StatCard
            label="Dry-runs"
            value={dryRuns.length}
            icon={FileCheck2}
            tone="muted"
            hint={`Not executed · ${selfTests.length} self-test run${selfTests.length === 1 ? '' : 's'} not counted`}
          />
          <StatCard label="Passed" value={noReal ? '—' : totals.passed} icon={CheckCircle2} tone="success" hint={noReal ? noRealHint : undefined} />
          <StatCard label="Failed" value={noReal ? '—' : totals.failed} icon={XCircle} tone="danger" hint={noReal ? noRealHint : undefined} />
          <StatCard label="Skipped" value={noReal ? '—' : totals.skipped} icon={MinusCircle} tone="muted" hint={noReal ? noRealHint : undefined} />
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader className="flex-row items-center justify-between space-y-0">
            <div className="space-y-1">
              <CardTitle>Recent Runs</CardTitle>
              <CardDescription>Latest 8 records · {environment} · dry-run and self-test records only</CardDescription>
            </div>
            <Button variant="outline" size="sm" asChild>
              <Link to="/runs">View all</Link>
            </Button>
          </CardHeader>
          <div className="border-t">
            {loading ? (
              <TableSkeleton rows={4} />
            ) : envRuns.length === 0 ? (
              <EmptyState
                title={mode === 'mock' ? 'Mock / Demo Mode: no data' : 'No runs yet'}
                description={`There are no records for ${environment} yet. You can create a dry-run in Test Modules.`}
                action={
                  <Button size="sm" asChild>
                    <Link to="/modules">Go to Test Modules</Link>
                  </Button>
                }
              />
            ) : (
              <RunsTable runs={envRuns.slice(0, 8)} compact />
            )}
          </div>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Modules</CardTitle>
            <CardDescription>From the registered test files</CardDescription>
          </CardHeader>
          <CardContent>
            {loading ? (
              <TableSkeleton rows={5} cols={2} />
            ) : modules.length === 0 ? (
              <EmptyState className="py-8" title="No modules" />
            ) : (
              <ul className="divide-y">
                {modules.map((m) => (
                  <li key={m.id} className="flex items-center justify-between gap-3 py-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium" title={m.name}>
                        {m.name}
                      </p>
                      <p className="truncate font-mono text-xs text-muted-foreground">{m.fileName}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="text-xs tabular-nums text-muted-foreground">{m.testCases.length}</span>
                      <SafetyBadge level={m.safety.level} />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
