import { Link, useSearchParams } from 'react-router-dom';
import { ExternalLink } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { RunStatusBadge } from '@/components/common/StatusBadge';
import { CardsSkeleton, EmptyState, ErrorState, TableSkeleton } from '@/components/common/PageStates';
import { ResultSummaryCards } from '@/components/results/ResultSummaryCards';
import { CaseResultsTable } from '@/components/results/CaseResultsTable';
import { RunPicker } from '@/components/runs/RunPicker';
import { useDashboard } from '@/context/DashboardContext';
import { runsForEnv, summarize } from '@/lib/runs';
import { formatDateTime } from '@/lib/utils';

/** Only results of real runs (source = real) are shown; dry-runs have no results and are not shown here */
export default function ResultsPage() {
  const { runs, loading, error, refresh, environment } = useDashboard();
  const [params, setParams] = useSearchParams();

  if (error) return <ErrorState message={error} onRetry={() => void refresh()} />;

  const realRuns = runsForEnv(runs, environment).filter((r) => r.source === 'real');
  const dryRunCount = runsForEnv(runs, environment).filter((r) => r.source === 'dry-run').length;
  const selectedId = params.get('run') ?? realRuns[0]?.id;
  const run = realRuns.find((r) => r.id === selectedId);

  return (
    <>
      <div className="flex flex-col gap-3 rounded-lg border bg-card p-4 shadow-sm md:flex-row md:items-center md:justify-between">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <span className="text-sm font-medium">Run</span>
          <RunPicker runs={realRuns} value={run?.id} onChange={(id) => setParams({ run: id })} />
        </div>
        {run && (
          <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
            <RunStatusBadge status={run.status} />
            <span>{formatDateTime(run.startedAt ?? run.createdAt)}</span>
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
        <>
          <CardsSkeleton />
          <Card>
            <TableSkeleton rows={8} cols={4} />
          </Card>
        </>
      ) : !run ? (
        <Card>
          <EmptyState
            title="No real test results"
            description={
              `There are no real test results for ${environment} yet (real execution is disabled).` +
              (dryRunCount
                ? ` ${dryRunCount} dry-run record${dryRunCount === 1 ? ' has' : 's have'} no results; see Test Runs for the planned tests.`
                : '') +
              ' Self-test results are shown in Test Runs, not here.'
            }
            action={
              <Button size="sm" variant="outline" asChild>
                <Link to="/runs">Go to Test Runs</Link>
              </Button>
            }
          />
        </Card>
      ) : (
        <>
          <ResultSummaryCards summary={summarize(run)} />
          <Card>
            <div className="border-b px-5 py-4">
              <h2 className="font-semibold">{run.moduleName}</h2>
              <p className="font-mono text-xs text-muted-foreground">
                {run.ticketId ? `${run.ticketId} · ` : ''}
                {run.file}
              </p>
            </div>
            <CaseResultsTable key={run.id} run={run} />
          </Card>
        </>
      )}
    </>
  );
}
