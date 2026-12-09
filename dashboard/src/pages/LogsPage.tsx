import { Link, useSearchParams } from 'react-router-dom';
import { ExternalLink, Info } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { RunStatusBadge } from '@/components/common/StatusBadge';
import { EmptyState, ErrorState, TableSkeleton } from '@/components/common/PageStates';
import { LogViewer } from '@/components/logs/LogViewer';
import { RunPicker } from '@/components/runs/RunPicker';
import { useDashboard } from '@/context/DashboardContext';
import { runsForEnv } from '@/lib/runs';

/**
 * Logs are tied to one run record.
 *  - dry-run:   backend validation log only
 *  - self-test: real stdout / stderr of a local fixture or mock process
 *  - real:      Playwright output (no real runs exist; real execution is disabled)
 */
export default function LogsPage() {
  const { runs, loading, error, refresh, environment } = useDashboard();
  const [params, setParams] = useSearchParams();

  if (error) return <ErrorState message={error} onRetry={() => void refresh()} />;

  const envRuns = runsForEnv(runs, environment);
  const selected = params.get('run') ?? envRuns[0]?.id;
  const run = envRuns.find((r) => r.id === selected);
  const logLabel =
    run?.source === 'real'
      ? 'Playwright output (real run)'
      : run?.source === 'self-test'
        ? 'Process output (local self-test, not an Amway test)'
        : 'Dry-run validation log (not test output)';

  return (
    <>
      <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-800">
        <Info className="mt-0.5 h-4 w-4 shrink-0" />
        <span>
          Logs from real Amway test runs are <strong>not available</strong> because real execution is disabled. You can
          view dry-run validation logs and the captured output of local self-test processes.
        </span>
      </div>

      <div className="flex flex-col gap-3 rounded-lg border bg-card p-4 shadow-sm md:flex-row md:items-center md:justify-between">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <span className="text-sm font-medium">Run</span>
          <RunPicker runs={envRuns} value={run?.id} onChange={(id) => setParams({ run: id })} />
        </div>
        {run && (
          <div className="flex items-center gap-3">
            <RunStatusBadge status={run.status} />
            <Button variant="outline" size="sm" asChild>
              <Link to={`/runs/${run.id}`}>
                Run details
                <ExternalLink />
              </Link>
            </Button>
          </div>
        )}
      </div>

      {loading ? (
        <Card>
          <TableSkeleton rows={10} cols={3} />
        </Card>
      ) : !run ? (
        <Card>
          <EmptyState title="No logs" description={`There are no run records for ${environment} yet.`} />
        </Card>
      ) : (
        <LogViewer
          logs={run.logs}
          live={run.status === 'queued' || run.status === 'running'}
          sourceLabel={logLabel}
          heightClass="h-[calc(100vh-380px)] min-h-[320px]"
        />
      )}
    </>
  );
}
